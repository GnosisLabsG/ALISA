// src/app/api/documents/upload/route.ts
//
// Mid-session document upload endpoint.
// Orchestrates the full pipeline:
//   1. Send file to Modal for conversion (PDF→MinerU, DOCX→Pandoc)
//      Modal handles image extraction + Supabase upload internally
//   2. Send markdown to Modal chunker (Docling + Voyage semantic chunking)
//   3. Embed chunks (OpenAI text-embedding-3-large)
//   4. Upsert to Pinecone (session namespace)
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

    console.log(`[upload] Converted: ${markdown.length} chars, title: "${title}"`);

    // -----------------------------------------------
    // 3. Chunk the document
    //    PDF/DOCX: Modal semantic chunker (Docling + Voyage)
    //    TXT/MD: simple local chunking
    // -----------------------------------------------
    console.log("[upload] Step 2/3: Chunking...");
    let chunks: ModalChunk[];

    if (fileType === "txt" || fileType === "md") {
      chunks = simpleChunk(markdown, documentId, file.name);
    } else {
      chunks = await chunkDocument(markdown, documentId, AGENT_ID);
    }

    if (chunks.length === 0) {
      return NextResponse.json(
        { error: "Document chunking produced no chunks" },
        { status: 422 }
      );
    }

    console.log(`[upload] Chunked into ${chunks.length} pieces`);

    // -----------------------------------------------
    // 4. Embed all chunks + upsert to Pinecone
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

    const texts = validChunks.map((c) => c.text);
    const allEmbeddings: number[][] = [];

    // Batch embeddings to stay within OpenAI limits
    for (let i = 0; i < texts.length; i += EMBEDDING_BATCH_SIZE) {
      const batch = texts.slice(i, i + EMBEDDING_BATCH_SIZE);
      console.log(`[upload] Embedding batch ${i / EMBEDDING_BATCH_SIZE + 1}: ${batch.length} texts`);
      const batchEmbeddings = await embedTexts(batch);
      console.log(`[upload] Got ${batchEmbeddings.length} embeddings (dim: ${batchEmbeddings[0]?.length})`);
      allEmbeddings.push(...batchEmbeddings);
    }

    console.log(`[upload] Total embeddings: ${allEmbeddings.length}`);

    // Build vectors array
    const vectors = [];

    for (let i = 0; i < validChunks.length; i++) {
      const embedding = allEmbeddings[i];
      if (!embedding || embedding.length === 0) {
        console.warn(`[upload] Skipping chunk ${i}: no embedding`);
        continue;
      }

      // Truncate text for metadata (Pinecone 40KB limit per vector)
      const metadataText = validChunks[i].text.slice(0, 8000);

      vectors.push({
        id: `${documentId}-chunk-${i}`,
        values: embedding.map((v: number) => Number(v)),
        metadata: {
          text: metadataText,
          document_id: documentId,
          document_name: file.name,
          headings: (validChunks[i].metadata.headings || []).join(" > "),
          content_type: validChunks[i].metadata.content_type || "text",
          chunk_index: i,
        },
      });
    }

    console.log(`[upload] Vectors to upsert: ${vectors.length}`);

    if (vectors.length === 0) {
      return NextResponse.json(
        { error: "No valid embeddings were generated" },
        { status: 422 }
      );
    }

    // Debug: log exact shape of first record
    const sample = vectors[0];
    console.log(`[upload] Sample record shape:`, JSON.stringify({
      id: sample.id,
      valuesType: typeof sample.values,
      valuesIsArray: Array.isArray(sample.values),
      valuesLength: sample.values.length,
      metadataKeys: Object.keys(sample.metadata),
    }));

    // Upsert to Pinecone
    const index = getIndex();
    const ns = index.namespace(namespace);

    // Try upserting a single record first to isolate the issue
    try {
      console.log(`[upload] Testing single vector upsert...`);
      await ns.upsert({ records: [vectors[0]] });
      console.log(`[upload] Single upsert succeeded!`);
    } catch (singleErr) {
      console.error(`[upload] Single upsert failed:`, singleErr);
      console.log(`[upload] Full first vector:`, JSON.stringify(vectors[0]).slice(0, 500));
      throw singleErr;
    }

    // Now upsert the rest in batches
    if (vectors.length > 1) {
      for (let i = 1; i < vectors.length; i += PINECONE_UPSERT_BATCH_SIZE) {
        const batch = vectors.slice(i, i + PINECONE_UPSERT_BATCH_SIZE);
        console.log(`[upload] Upserting batch of ${batch.length}`);
        await ns.upsert({ records: batch });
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
          chunk_index: chunks.length,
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
        chunk_index: chunks.length,
      },
    });
  }

  return chunks;
}