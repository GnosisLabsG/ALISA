// src/lib/rerank.ts
//
// Reranking using Pinecone's built-in reranker (bge-reranker-v2-m3).
// Takes raw Pinecone results and reranks them against the query.

import { getPinecone } from "./pinecone";

interface RerankInput {
  id: string;
  text: string;
  metadata?: Record<string, unknown>;
}

interface RerankResult {
  id: string;
  text: string;
  score: number;
  metadata?: Record<string, unknown>;
}

/**
 * Rerank documents using Pinecone's bge-reranker-v2-m3.
 * @param query - The user's search query
 * @param documents - Documents to rerank
 * @param topN - Number of top results to return
 */
export async function rerankDocuments(
  query: string,
  documents: RerankInput[],
  topN = 5
): Promise<RerankResult[]> {
  if (documents.length === 0) return [];
  if (documents.length <= topN) {
    // No need to rerank if we have fewer docs than requested
    return documents.map((d) => ({ ...d, score: 1 }));
  }

  const pc = getPinecone();

  const rerankResponse = await pc.inference.rerank(
    "bge-reranker-v2-m3",
    query,
    documents.map((d) => ({ id: d.id, text: d.text })),
    { topN }
  );

  return rerankResponse.data.map((r) => {
    const original = documents[r.index];
    return {
      id: original.id,
      text: original.text,
      score: r.score,
      metadata: original.metadata,
    };
  });
}