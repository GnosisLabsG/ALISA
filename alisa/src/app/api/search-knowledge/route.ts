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

import { NextRequest, NextResponse } from "next/server";
import { queryPinecone } from "@/lib/pinecone";
import { embedText } from "@/lib/embeddings";
import { rerankDocuments } from "@/lib/rerank";
import { SEARCH_CHUNK_COUNT } from "@/lib/constants";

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

    if (candidates.length === 0) {
      console.log("[search-knowledge] No results found");
      return NextResponse.json({ chunks: [] });
    }

    // Step 3: Rerank
    const reranked = await rerankDocuments(
      query,
      candidates.map((c) => ({
        id: c.id,
        text: c.text,
        metadata: c.metadata,
      })),
      SEARCH_CHUNK_COUNT
    );

    // Step 4: Format chunks for Gemini
    // Preserve <image-link>, $$LaTeX$$, and <table> markup
    const chunks = reranked.map((r, i) => {
      const headings = getHeadingsString(r.metadata?.headings);

      return {
        index: i + 1,
        heading: headings,
        content: r.text,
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