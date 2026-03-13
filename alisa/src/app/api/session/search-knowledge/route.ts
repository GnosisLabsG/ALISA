// src/app/api/session/search-knowledge/route.ts
//
// RAG query endpoint called when Gemini invokes the
// search_knowledge_base function tool.
//
// Flow:
//   1. Embed the query with text-embedding-3-large (dense vector)
//   2. Encode the query with BM25 (sparse vector, ~1ms)
//   3. Apply hybrid scaling (alpha=0.7: 70% semantic, 30% keyword)
//   4. Query Pinecone with both dense + sparse (hybrid search)
//   5. Rerank with bge-reranker-v2-m3
//   6. Return top chunks (with images, LaTeX, tables preserved)
//   7. Truncate each chunk to MAX_SEARCH_CHUNK_CHARS to prevent
//      FUNCTION_PAYLOAD_TOO_LARGE errors in Gemini Live API
//
// Hybrid search combines semantic similarity (dense embeddings) with
// exact keyword matching (BM25 sparse vectors). This catches cases where
// embeddings miss exact terms like "TS-999" or specific names that
// BM25 finds via token matching.
//
// Falls back to pure dense search if BM25 params aren't loaded.

import { NextRequest, NextResponse } from "next/server";
import { queryPinecone } from "@/lib/pinecone";
import { embedText } from "@/lib/embeddings";
import { rerankDocuments } from "@/lib/rerank";
import { SEARCH_CHUNK_COUNT, MAX_SEARCH_CHUNK_CHARS } from "@/lib/constants";
import { encodeBM25Query, hybridScale, isBM25Available } from "@/lib/bm25/encoder";

// Hybrid search alpha: 0.7 = 70% semantic, 30% keyword
// This matches Anthropic's recommendation for contextual retrieval.
// Higher alpha = more semantic, lower = more keyword.
const HYBRID_ALPHA = 0.7;

interface SearchRequest {
  query: string;
  sessionId: string;
  namespace: string;
}

/** Safely get headings as a string, handling both array and string formats */
function getHeadingsString(headings: unknown): string {
  if (Array.isArray(headings)) return headings.join(" > ") || "General";
  if (typeof headings === "string") return headings || "General";
  return "General";
}

export async function POST(req: NextRequest) {
  try {
    const body: SearchRequest = await req.json();
    const { query, namespace } = body;

    if (!query || !namespace) {
      return NextResponse.json(
        { error: "query and namespace are required" },
        { status: 400 }
      );
    }

    console.log(`[search-knowledge] Query: "${query}" in namespace: ${namespace}`);

    // Step 1: Embed the query (dense vector)
    const denseEmbedding = await embedText(query);

    // Step 2: Encode query with BM25 (sparse vector, ~1ms)
    const rawSparse = encodeBM25Query(query);
    const hasSparse = !!rawSparse;

    // Step 3: Apply hybrid scaling if BM25 is available
    let queryDense = denseEmbedding;
    let querySparse: { indices: number[]; values: number[] } | undefined;

    if (rawSparse && isBM25Available()) {
      const scaled = hybridScale(denseEmbedding, rawSparse, HYBRID_ALPHA);
      queryDense = scaled.scaledDense;
      querySparse = scaled.scaledSparse;
      console.log(
        `[search-knowledge] Hybrid search: alpha=${HYBRID_ALPHA}, ` +
          `sparse terms=${rawSparse.indices.length}`
      );
    } else {
      console.log(`[search-knowledge] Pure dense search (BM25 not available)`);
    }

    // Step 4: Query Pinecone — fetch more than we need for reranking
    const candidateCount = SEARCH_CHUNK_COUNT * 4; // 20 candidates → rerank to 5
    const candidates = await queryPinecone(
      queryDense,
      namespace,
      candidateCount,
      undefined,    // no metadata filter
      querySparse   // sparse vector for hybrid search (undefined = pure dense)
    );

    console.log(
      `[search-knowledge] Pinecone returned ${candidates.length} candidates` +
        (hasSparse ? " (hybrid)" : " (dense only)")
    );

    if (candidates.length === 0) {
      console.log("[search-knowledge] No results found");
      return NextResponse.json({ chunks: [] });
    }

    // Debug: log candidate text lengths to catch empty metadata
    const textLengths = candidates.map((c) => ({
      id: c.id,
      textLen: c.text?.length ?? 0,
      score: c.score,
    }));
    console.log("[search-knowledge] Candidate text lengths:", JSON.stringify(textLengths));

    // Filter candidates with actual text content before reranking
    const withText = candidates.filter((c) => c.text && c.text.trim().length > 0);
    console.log(
      `[search-knowledge] Candidates with text: ${withText.length}/${candidates.length}`
    );

    if (withText.length === 0) {
      console.log("[search-knowledge] All candidates have empty text");
      return NextResponse.json({ chunks: [] });
    }

    // Step 5: Rerank (uses original text from metadata, not contextual_text)
    const reranked = await rerankDocuments(
      query,
      withText.map((c) => ({
        id: c.id,
        text: c.text,
        metadata: c.metadata,
      })),
      SEARCH_CHUNK_COUNT
    );

    // Step 6: Format chunks for Gemini (with per-chunk size limit)
    const chunks = reranked.map((r, i) => {
      const headings = getHeadingsString(r.metadata?.headings);
      const content =
        r.text.length > MAX_SEARCH_CHUNK_CHARS
          ? r.text.slice(0, MAX_SEARCH_CHUNK_CHARS) + "\n...[truncated]"
          : r.text;

      return {
        index: i + 1,
        heading: headings,
        content,
        relevanceScore: r.score,
      };
    });

    console.log(
      `[search-knowledge] Returning ${chunks.length} chunks ` +
        `(from ${candidates.length} candidates, hybrid=${hasSparse})`
    );

    return NextResponse.json({ chunks });
  } catch (error) {
    console.error("[search-knowledge] Error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Search failed" },
      { status: 500 }
    );
  }
}