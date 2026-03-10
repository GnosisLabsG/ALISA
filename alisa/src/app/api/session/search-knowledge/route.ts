// src/app/api/session/search-knowledge/route.ts
//
// RAG query endpoint called when Gemini invokes the
// search_knowledge_base function tool.
//
// Flow:
//   1. Embed the query with text-embedding-3-large
//   2. Query Pinecone (session namespace)
//   3. Rerank with bge-reranker-v2-m3
//   4. Return top chunks (with images, LaTeX, tables preserved)
//   5. Truncate each chunk to MAX_SEARCH_CHUNK_CHARS to prevent
//      FUNCTION_PAYLOAD_TOO_LARGE errors in Gemini Live API

import { NextRequest, NextResponse } from "next/server";
import { queryPinecone } from "@/lib/pinecone";
import { embedText } from "@/lib/embeddings";
import { rerankDocuments } from "@/lib/rerank";
import { SEARCH_CHUNK_COUNT, MAX_SEARCH_CHUNK_CHARS } from "@/lib/constants";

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

    // Step 1: Embed the query
    const embedding = await embedText(query);

    // Step 2: Query Pinecone — fetch more than we need for reranking
    const candidateCount = SEARCH_CHUNK_COUNT * 4; // 20 candidates → rerank to 5
    const candidates = await queryPinecone(
      embedding,
      namespace,
      candidateCount
    );

    console.log(
      `[search-knowledge] Pinecone returned ${candidates.length} candidates`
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

    // Step 3: Rerank
    const reranked = await rerankDocuments(
      query,
      withText.map((c) => ({
        id: c.id,
        text: c.text,
        metadata: c.metadata,
      })),
      SEARCH_CHUNK_COUNT
    );

    // Step 4: Format chunks for Gemini (with per-chunk size limit)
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
      `[search-knowledge] Returning ${chunks.length} chunks (from ${candidates.length} candidates)`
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