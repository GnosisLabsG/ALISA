// src/app/api/documents/upload/route.ts
//
// Mid-session document upload endpoint.
// Orchestrates the full pipeline:
//   1. Send file to Modal for conversion (PDF→MinerU, DOCX→Pandoc)
//      Modal handles image extraction + Supabase upload internally
//   2. Send markdown to Modal chunker (Docling + Voyage semantic chunking)
//      Chunker produces: contextual_text, sparse_values, rich metadata
//   3. Embed chunks (OpenAI text-embedding-3-large)
//      Uses contextual_text for embedding when available (Contextual Retrieval)
//   4. Upsert to Pinecone (session namespace)
//      Includes sparse vectors for hybrid search when available
//
// Accepts: multipart FormData with fields:
//   - file: the document file
//   - sessionId: current session ID
//   - namespace: Pinecone namespace for this session

import { NextRequest, NextResponse } from "next/server";
import { convertPdf, convertDocx, chunkDocument, type ModalChunk } from "@/lib/modal";
import { embedTexts } from "@/lib/embeddings";
import { getIndex } from "@/lib/pinecone";
import {
  MAX_UPLOAD_SIZE_MB,
  EMBEDDING_BATCH_SIZE,
  PINECONE_UPSERT_BATCH_SIZE,
} from "@/lib/constants";

// File types we support
const SUPPORTED_TYPES: Record<string, string> = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "text/plain": "txt",
  "text/markdown": "md",
};

// Agent ID used for Modal storage paths
const AGENT_ID = "alisa";

/**
 * Get the text to embed for a chunk.
 * Prefers contextual_text (LLM-enhanced) over plain text.
 * This is the key to Contextual Retrieval — the embedding captures
 * richer semantic context from the LLM-generated prefix.
 */
function getEmbeddingText(chunk: ModalChunk): string {
  return chunk.contextual_text || chunk.text;
}

export async function POST(req: NextRequest) {
  const startTime = Date.now();

  try {
    // -----------------------------------------------
    // 1. Parse FormData
    // -----------------------------------------------
    const formData = await req.formData();
    const file = formData.get("file") as File | null;
    const sessionId = formData.get("sessionId") as string | null;
    const namespace = formData.get("namespace") as string | null;

    if (!file || !sessionId || !namespace) {
      return NextResponse.json(
        { error: "file, sessionId, and namespace are required" },
        { status: 400 }
      );
    }

    // Validate file type
    const fileType = SUPPORTED_TYPES[file.type];
    if (!fileType) {
      return NextResponse.json(
        { error: `Unsupported file type: ${file.type}. Supported: PDF, DOCX, TXT, MD` },
        { status: 400 }
      );
    }

    // Validate file size
    if (file.size > MAX_UPLOAD_SIZE_MB * 1024 * 1024) {
      return NextResponse.json(
        { error: `File too large. Maximum size is ${MAX_UPLOAD_SIZE_MB}MB` },
        { status: 400 }
      );
    }

    const documentId = `doc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    console.log(`[upload] Starting pipeline for "${file.name}" (${fileType}) — doc: ${documentId}`);

    // Read file into buffer once
    const fileBuffer = Buffer.from(await file.arrayBuffer());

    // -----------------------------------------------
    // 2. Convert to Markdown
    //    PDF/DOCX: sent directly to Modal (handles images internally)
    //    TXT/MD: read content directly, no conversion needed
    // -----------------------------------------------
    console.log("[upload] Step 1/3: Converting to Markdown...");
    let markdown: string;
    let title: string = file.name.replace(/\.[^.]+$/, "");

    if (fileType === "pdf") {
      const result = await convertPdf(fileBuffer, file.name, AGENT_ID, documentId);
      markdown = result.markdown;
    } else if (fileType === "docx") {
      const result = await convertDocx(fileBuffer, file.name, AGENT_ID, documentId);
      markdown = result.markdown;
    } else {
      // TXT / MD — read directly
      markdown = new TextDecoder().decode(fileBuffer);
    }

    if (!markdown || markdown.trim().length === 0) {
      return NextResponse.json(
        { error: "Document conversion produced empty content" },
        { status: 422 }
      );
    }

    // Diagnostic: log markdown preview to check image URLs
    console.log(`[upload] Converted: ${markdown.length} chars, title: "${title}"`);
    console.log(`[upload] Markdown preview (first 1000 chars):`, markdown.slice(0, 1000));

    // -----------------------------------------------
    // 3. Chunk the document
    //    PDF/DOCX: Modal semantic chunker (Docling + Voyage)
    //      → produces contextual_text + sparse_values
    //    TXT/MD: simple local chunking (no contextual/sparse)
    // -----------------------------------------------
    console.log("[upload] Step 2/3: Chunking...");
    let chunks: ModalChunk[];

    if (fileType === "txt" || fileType === "md") {
      chunks = simpleChunk(markdown, documentId, file.name);
    } else {
      chunks = await chunkDocument(
        markdown,
        documentId,
        AGENT_ID,
        fileType,     // source_type: "pdf" or "docx"
        file.name     // source_file: original filename
      );
    }

    if (chunks.length === 0) {
      return NextResponse.json(
        { error: "Document chunking produced no chunks" },
        { status: 422 }
      );
    }

    // Log contextual retrieval stats
    const contextualCount = chunks.filter(
      (c) => c.contextual_text && c.contextual_text !== c.text
    ).length;
    const sparseCount = chunks.filter(
      (c) => c.sparse_values && c.sparse_values.indices.length > 0
    ).length;
    console.log(
      `[upload] Chunked into ${chunks.length} pieces ` +
        `(${contextualCount} contextual, ${sparseCount} with sparse vectors)`
    );

    // -----------------------------------------------
    // 4. Embed all chunks + upsert to Pinecone
    //    Uses contextual_text for embedding (Contextual Retrieval)
    //    Includes sparse vectors for hybrid search
    // -----------------------------------------------
    console.log("[upload] Step 3/3: Embedding & indexing...");

    // Filter out any chunks with empty text
    const validChunks = chunks.filter((c) => c.text && c.text.trim().length > 0);
    console.log(`[upload] Valid chunks for embedding: ${validChunks.length}/${chunks.length}`);

    if (validChunks.length === 0) {
      return NextResponse.json(
        { error: "All chunks were empty after processing" },
        { status: 422 }
      );
    }

    // Use contextual_text for embedding when available, fall back to text
    const textsToEmbed = validChunks.map((c) => getEmbeddingText(c));
    const allEmbeddings: number[][] = [];

    // Batch embeddings to stay within OpenAI limits
    for (let i = 0; i < textsToEmbed.length; i += EMBEDDING_BATCH_SIZE) {
      const batch = textsToEmbed.slice(i, i + EMBEDDING_BATCH_SIZE);
      console.log(`[upload] Embedding batch ${i / EMBEDDING_BATCH_SIZE + 1}: ${batch.length} texts`);
      const batchEmbeddings = await embedTexts(batch);
      console.log(`[upload] Got ${batchEmbeddings.length} embeddings (dim: ${batchEmbeddings[0]?.length})`);
      allEmbeddings.push(...batchEmbeddings);
    }

    console.log(`[upload] Total embeddings: ${allEmbeddings.length}`);

    // Build vectors array with rich metadata + sparse vectors
    const vectors = [];

    for (let i = 0; i < validChunks.length; i++) {
      const chunk = validChunks[i];
      const embedding = allEmbeddings[i];
      if (!embedding || embedding.length === 0) {
        console.warn(`[upload] Skipping chunk ${i}: no embedding`);
        continue;
      }

      // Store original text for display/reranking (Pinecone 40KB limit per vector)
      const metadataText = chunk.text.slice(0, 8000);

      // Build rich metadata
      const metadata: Record<string, unknown> = {
        // Core fields
        text: metadataText,
        document_id: documentId,
        document_name: file.name,
        chunk_index: i,

        // Structural metadata from chunker
        headings: (chunk.metadata.headings || []).join(" > "),
        content_type: chunk.metadata.content_type || "text",
        source_type: chunk.metadata.source_type || fileType,
        chunk_type: chunk.metadata.type || "content", // "schema" or "content"

        // Statistics
        char_count: chunk.statistics?.char_count || chunk.text.length,

        // Pipeline flags (useful for debugging in Pinecone dashboard)
        has_contextual: !!(chunk.contextual_text && chunk.contextual_text !== chunk.text),
        has_sparse: !!(chunk.sparse_values && chunk.sparse_values.indices.length > 0),
      };

      // Include source_url for web source chunks
      if (chunk.source_url) {
        metadata.source_url = chunk.source_url;
      }

      // Build the vector record
      const record: Record<string, unknown> = {
        id: `${documentId}-chunk-${i}`,
        values: embedding.map((v: number) => Number(v)),
        metadata,
      };

      // Include sparse values for hybrid search when available
      if (chunk.sparse_values && chunk.sparse_values.indices.length > 0) {
        record.sparseValues = {
          indices: chunk.sparse_values.indices,
          values: chunk.sparse_values.values,
        };
      }

      vectors.push(record);
    }

    console.log(`[upload] Vectors to upsert: ${vectors.length}`);

    if (vectors.length === 0) {
      return NextResponse.json(
        { error: "No valid embeddings were generated" },
        { status: 422 }
      );
    }

    // Debug: log shape of first record
    const sample = vectors[0];
    console.log(`[upload] Sample record shape:`, JSON.stringify({
      id: sample.id,
      valuesLength: (sample.values as number[]).length,
      hasSparse: !!sample.sparseValues,
      sparseLength: sample.sparseValues
        ? (sample.sparseValues as { indices: number[] }).indices.length
        : 0,
      metadataKeys: Object.keys(sample.metadata as Record<string, unknown>),
    }));

    // Upsert to Pinecone
    const index = getIndex();
    const ns = index.namespace(namespace);

    // Test single upsert first to isolate issues
    try {
      console.log(`[upload] Testing single vector upsert...`);
      await ns.upsert({ records: [vectors[0]] as any });
      console.log(`[upload] Single upsert succeeded!`);
    } catch (singleErr) {
      console.error(`[upload] Single upsert failed:`, singleErr);
      console.log(`[upload] Full first vector:`, JSON.stringify(vectors[0]).slice(0, 500));
      throw singleErr;
    }

    // Upsert the rest in batches
    if (vectors.length > 1) {
      for (let i = 1; i < vectors.length; i += PINECONE_UPSERT_BATCH_SIZE) {
        const batch = vectors.slice(i, i + PINECONE_UPSERT_BATCH_SIZE);
        console.log(`[upload] Upserting batch of ${batch.length}`);
        await ns.upsert({ records: batch as any });
      }
    }

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`[upload] Done! ${vectors.length} chunks indexed in ${elapsed}s`);

    return NextResponse.json({
      documentId,
      fileName: file.name,
      title,
      chunkCount: vectors.length,
      elapsedSeconds: parseFloat(elapsed),
    });
  } catch (error) {
    console.error("[upload] Pipeline error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Upload pipeline failed" },
      { status: 500 }
    );
  }
}

// -----------------------------------------------
// Simple local chunking for TXT/MD files
// (No contextual retrieval or sparse vectors — these
// are lightweight files that don't go through Modal)
// -----------------------------------------------

function simpleChunk(
  text: string,
  documentId: string,
  fileName: string,
  maxChunkSize = 1000,
  overlap = 150
): ModalChunk[] {
  const chunks: ModalChunk[] = [];
  const paragraphs = text.split(/\n{2,}/);
  let current = "";

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;

    if (current.length + trimmed.length + 2 > maxChunkSize && current.length > 0) {
      chunks.push({
        text: current.trim(),
        metadata: {
          headings: [fileName],
          content_type: "text",
          source_type: fileName.endsWith(".md") ? "md" : "txt",
          source_file: fileName,
          type: "content",
        },
        statistics: {
          char_count: current.trim().length,
        },
      });

      const words = current.split(/\s+/);
      const overlapWords = words.slice(-Math.ceil(overlap / 5));
      current = overlapWords.join(" ") + "\n\n" + trimmed;
    } else {
      current += (current ? "\n\n" : "") + trimmed;
    }
  }

  if (current.trim()) {
    chunks.push({
      text: current.trim(),
      metadata: {
        headings: [fileName],
        content_type: "text",
        source_type: fileName.endsWith(".md") ? "md" : "txt",
        source_file: fileName,
        type: "content",
      },
      statistics: {
        char_count: current.trim().length,
      },
    });
  }

  return chunks;
}