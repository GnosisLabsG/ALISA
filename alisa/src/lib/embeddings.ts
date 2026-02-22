// src/lib/embeddings.ts

import OpenAI from "openai";

let client: OpenAI | null = null;

function getOpenAI() {
  if (!client) {
    client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY! });
  }
  return client;
}

/**
 * Generate embedding using OpenAI text-embedding-3-large.
 * Used for both indexing and querying Pinecone.
 */
export async function embedText(text: string): Promise<number[]> {
  const openai = getOpenAI();
  const res = await openai.embeddings.create({
    model: "text-embedding-3-large",
    input: text,
  });
  return res.data[0].embedding;
}

/**
 * Batch embed multiple texts.
 */
export async function embedTexts(texts: string[]): Promise<number[][]> {
  const openai = getOpenAI();
  const res = await openai.embeddings.create({
    model: "text-embedding-3-large",
    input: texts,
  });
  return res.data.map((d) => d.embedding);
}