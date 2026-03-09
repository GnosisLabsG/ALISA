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
    agent_id?: string;
    [key: string]: unknown;
  };
}

/**
 * Query Pinecone for relevant chunks.
 * @param embedding - The query embedding vector
 * @param namespace - Session namespace
 * @param topK - Number of results
 * @param filter - Optional metadata filter
 */
export async function queryPinecone(
  embedding: number[],
  namespace: string,
  topK = 20,
  filter?: Record<string, unknown>
): Promise<PineconeChunk[]> {
  const index = getIndex();
  const ns = index.namespace(namespace);

  const results = await ns.query({
    vector: embedding,
    topK,
    includeMetadata: true,
    filter,
  });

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
    // We check the message string because class names get minified by bundlers,
    // so constructor.name === "PineconeNotFoundError" won't work in production.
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