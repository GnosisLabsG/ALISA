// src/lib/rerank.ts
//
// Reranking using Pinecone's built-in reranker (bge-reranker-v2-m3).
// Takes raw Pinecone results and reranks them against the query.
// Falls back to score-based sorting if reranking fails.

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
 * Falls back to returning top docs by original score if rerank fails.
 *
 * @param query - The user's search query
 * @param documents - Documents to rerank
 * @param topN - Number of top results to return
 */
export async function rerankDocuments(
  query: string,
  documents: RerankInput[],
  topN = 5
): Promise<RerankResult[]> {
  // Filter out documents with empty/missing text
  const validDocs = documents.filter((d) => d.text && d.text.trim().length > 0);

  if (validDocs.length === 0) return [];
  if (validDocs.length <= topN) {
    return validDocs.map((d) => ({ ...d, score: 1 }));
  }

  try {
    const pc = getPinecone();

    const rerankResponse = await pc.inference.rerank({
      model: "bge-reranker-v2-m3",
      query,
      documents: validDocs.map((d) => ({ id: d.id, text: d.text })),
      topN,
    });

    return rerankResponse.data.map((r) => {
      const original = validDocs[r.index];
      return {
        id: original.id,
        text: original.text,
        score: r.score,
        metadata: original.metadata,
      };
    });
  } catch (err) {
    // Fallback: return top N docs without reranking
    console.warn("[rerank] Rerank failed, falling back to score-based sort:", err);
    return validDocs.slice(0, topN).map((d) => ({
      ...d,
      score: 1,
    }));
  }
}