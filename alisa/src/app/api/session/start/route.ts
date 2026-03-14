// src/app/api/session/start/route.ts
//
// Creates a new live learning session:
// 1. Validates model availability via Google GenAI SDK
// 2. Queries Pinecone for broad context from selected documents
// 3. Builds system instruction with RAG chunks
// 4. Generates Live API session config using SDK types
// 5. Returns config the client needs to connect
//
// Uses the Google GenAI SDK (@google/genai) for model validation
// and session configuration. The client then connects to the
// Gemini Live API via the official WebSocket protocol for
// real-time audio/video streaming.

import { NextRequest, NextResponse } from "next/server";
import { getGenAI } from "@/lib/genai";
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

    // ------------------------------------------------
    // Step 1: Initialize GenAI SDK and validate model
    // ------------------------------------------------
    const ai = getGenAI();

    // Validate the model exists and is accessible via the SDK.
    // This catches misconfigured API keys or unavailable models
    // before the client attempts a WebSocket connection.
    try {
      const modelInfo = await ai.models.get({
        model: `models/${GEMINI_MODEL}`,
      });
      console.log(
        `[session/start] Model validated via GenAI SDK: ${modelInfo.name}, ` +
          `inputTokenLimit: ${modelInfo.inputTokenLimit}`
      );
    } catch (modelErr) {
      console.error("[session/start] Model validation failed:", modelErr);
      return NextResponse.json(
        {
          error: `Model "${GEMINI_MODEL}" is not available. Check your API key and model access.`,
        },
        { status: 500 }
      );
    }

    // ------------------------------------------------
    // Step 2: Fetch broad context from Pinecone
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
    // Step 3: Build system instruction
    // ------------------------------------------------
    const systemInstruction = buildSystemInstruction(preloadedChunks);

    // ------------------------------------------------
    // Step 4: Return session config
    // The client uses this config to connect to the
    // Gemini Live API via the official WebSocket protocol.
    // ------------------------------------------------
    const apiKey = process.env.GOOGLE_API_KEY!;

    console.log(`[session/start] Session ${sessionId} created (model: ${GEMINI_MODEL})`);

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