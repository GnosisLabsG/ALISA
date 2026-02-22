// src/app/api/session/start/route.ts
//
// Creates a new live learning session:
// 1. Queries Pinecone for broad context from selected documents
// 2. Builds system instruction with RAG chunks
// 3. Generates a Gemini ephemeral token (locked to config)
// 4. Returns everything the client needs to connect

import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { queryPinecone } from "@/lib/pinecone";
import { embedText } from "@/lib/embeddings";
import { buildSystemInstruction } from "@/lib/session/system-instruction";
import { SESSION_TOOLS } from "@/lib/session/tools";
import { GEMINI_MODEL, PRELOAD_CHUNK_COUNT } from "@/lib/constants";

interface StartSessionRequest {
  documentIds?: string[];
  sessionId: string;
  sourceNamespace: string; // The namespace where documents are already indexed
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
    // Step 1: Fetch broad context from Pinecone
    // ------------------------------------------------
    let preloadedChunks: Awaited<ReturnType<typeof queryPinecone>> = [];

    if (documentIds?.length && sourceNamespace) {
      // Embed a broad query to get general coverage of the documents
      const broadQuery =
        "main topics concepts key ideas summary overview introduction";
      const embedding = await embedText(broadQuery);

      // Query with document filter to get chunks from selected docs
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
    // Step 3: Generate ephemeral token
    // ------------------------------------------------
    const genai = new GoogleGenAI({ apiKey: process.env.GOOGLE_API_KEY! });

    const now = new Date();
    const expireTime = new Date(now.getTime() + 30 * 60 * 1000); // 30 min
    const newSessionExpireTime = new Date(now.getTime() + 2 * 60 * 1000); // 2 min

    const tokenResponse = await genai.authTokens.create({
      config: {
        uses: 1,
        expireTime: expireTime.toISOString(),
        newSessionExpireTime: newSessionExpireTime.toISOString(),
        liveConnectConstraints: {
          model: `models/${GEMINI_MODEL}`,
          config: {
            sessionResumption: {},
            temperature: 0.7,
            responseModalities: ["AUDIO"],
          },
        },
        httpOptions: { apiVersion: "v1alpha" },
      },
    });

    const ephemeralToken = tokenResponse.name;

    if (!ephemeralToken) {
      throw new Error("Failed to generate ephemeral token");
    }

    console.log(`[session/start] Session ${sessionId} created with token`);

    // ------------------------------------------------
    // Step 4: Return session config to client
    // ------------------------------------------------
    return NextResponse.json({
      sessionId,
      ephemeralToken,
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