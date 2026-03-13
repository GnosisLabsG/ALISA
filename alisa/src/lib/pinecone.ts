// src/lib/pinecone.ts

import { Pinecone } from "@pinecone-database/pinecone";

let client: Pinecone | null = null;

export function getPinecone() {
  if (!client) {
    client = new Pinecone({ apiKey: process.env.PINECONE_API_KEY! });
  }
  return client;
}

export function getIndex() {
  return getPinecone().index(process.env.PINECONE_INDEX!);
}

export interface PineconeChunk {
  id: string;
  score: number;
  text: string;
  metadata: {
    headings?: string[];
    content_type?: string;
    document_id?: string;
    source_type?: string;
    source_url?: string;
    chunk_type?: string;
    has_contextual?: boolean;
    has_sparse?: boolean;
    [key: string]: unknown;
  };
}

/**
 * Query Pinecone for relevant chunks.
 * Supports hybrid dense+sparse search when a sparseVector is provided.
 *
 * For hybrid search, the index must use dotproduct metric.
 * The caller should pre-scale dense and sparse vectors using hybridScale()
 * before passing them here (alpha weighting).
 *
 * @param embedding - The query embedding vector (dense)
 * @param namespace - Session namespace
 * @param topK - Number of results
 * @param filter - Optional metadata filter
 * @param sparseVector - Optional BM25 sparse vector for hybrid search
 */
export async function queryPinecone(
  embedding: number[],
  namespace: string,
  topK = 20,
  filter?: Record<string, unknown>,
  sparseVector?: { indices: number[]; values: number[] }
): Promise<PineconeChunk[]> {
  const index = getIndex();
  const ns = index.namespace(namespace);

  // Build query params
  const queryParams: Record<string, unknown> = {
    vector: embedding,
    topK,
    includeMetadata: true,
  };

  if (filter) {
    queryParams.filter = filter;
  }

  // Add sparse vector for hybrid search (requires dotproduct metric index)
  if (sparseVector && sparseVector.indices.length > 0) {
    queryParams.sparseVector = {
      indices: sparseVector.indices,
      values: sparseVector.values,
    };
  }

  const results = await ns.query(queryParams);

  return (results.matches || []).map((m) => ({
    id: m.id,
    score: m.score ?? 0,
    text: (m.metadata?.text as string) || "",
    metadata: (m.metadata as PineconeChunk["metadata"]) || {},
  }));
}

/**
 * Delete all vectors in a namespace.
 * Called when a session ends to clean up session-scoped data.
 */
export async function deleteNamespace(namespace: string): Promise<void> {
  try {
    const index = getIndex();
    const ns = index.namespace(namespace);
    await ns.deleteAll();
    console.log(`[pinecone] Deleted namespace: ${namespace}`);
  } catch (err: unknown) {
    // Pinecone returns 404 if namespace is already empty — safe to ignore.
    const is404 =
      err instanceof Error &&
      (err.message?.includes("404") || err.message?.includes("not found"));
    if (is404) {
      console.log(`[pinecone] Namespace already empty: ${namespace}`);
    } else {
      throw err;
    }
  }
}