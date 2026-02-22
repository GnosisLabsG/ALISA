// src/app/api/session/start/route.ts
//
// Creates a new live learning session:
// 1. Queries Pinecone for broad context from selected documents
// 2. Builds system instruction with RAG chunks
// 3. Returns API key + config the client needs to connect
//
// Note: Ephemeral tokens require a paid Gemini plan.
// For free-tier, we pass the API key through the server route
// so it's never hardcoded in client code.

import { NextRequest, NextResponse } from "next/server";
import { queryPinecone } from "@/lib/pinecone";
import { embedText } from "@/lib/embeddings";
import { buildSystemInstruction } from "@/lib/session/system-instruction";
import { SESSION_TOOLS } from "@/lib/session/tools";
import { GEMINI_MODEL, PRELOAD_CHUNK_COUNT } from "@/lib/constants";

interface StartSessionRequest {
  documentIds?: string[];
  sessionId: string;
  sourceNamespace: string;
  voice?: string;
}

export async function POST(req: NextRequest) {
  try {
    const body: StartSessionRequest = await req.json();
    const { documentIds, sessionId, sourceNamespace, voice } = body;

    if (!sessionId) {
      return NextResponse.json(
        { error: "sessionId is required" },
        { status: 400 }
      );
    }

    const apiKey = process.env.GOOGLE_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: "GOOGLE_API_KEY is not configured" },
        { status: 500 }
      );
    }

    // ------------------------------------------------
    // Step 1: Fetch broad context from Pinecone
    // ------------------------------------------------
    let preloadedChunks: Awaited<ReturnType<typeof queryPinecone>> = [];

    if (documentIds?.length && sourceNamespace) {
      const broadQuery =
        "main topics concepts key ideas summary overview introduction";
      const embedding = await embedText(broadQuery);

      preloadedChunks = await queryPinecone(
        embedding,
        sourceNamespace,
        PRELOAD_CHUNK_COUNT,
        documentIds.length > 0
          ? { document_id: { $in: documentIds } }
          : undefined
      );

      console.log(
        `[session/start] Loaded ${preloadedChunks.length} chunks from ${documentIds.length} documents`
      );
    }

    // ------------------------------------------------
    // Step 2: Build system instruction
    // ------------------------------------------------
    const systemInstruction = buildSystemInstruction(preloadedChunks);

    // ------------------------------------------------
    // Step 3: Return session config
    // ------------------------------------------------
    console.log(`[session/start] Session ${sessionId} created`);

    return NextResponse.json({
      sessionId,
      apiKey,
      model: GEMINI_MODEL,
      systemInstruction,
      tools: SESSION_TOOLS,
      voice: voice || "Puck",
      preloadedChunkCount: preloadedChunks.length,
    });
  } catch (error) {
    console.error("[session/start] Error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Internal error" },
      { status: 500 }
    );
  }
}