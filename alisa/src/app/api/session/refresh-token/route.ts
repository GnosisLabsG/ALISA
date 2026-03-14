// src/app/api/session/refresh-token/route.ts
//
// Generates a fresh ephemeral token for session resumption.
// Called when the current token is about to expire (~every 10 min).
//
// Uses the shared Google GenAI SDK client for token generation.

import { NextRequest, NextResponse } from "next/server";
import { Modality } from "@google/genai";
import { getGenAI } from "@/lib/genai";
import { GEMINI_MODEL } from "@/lib/constants";

export async function POST(req: NextRequest) {
  try {
    const { sessionId } = await req.json();

    if (!sessionId) {
      return NextResponse.json(
        { error: "sessionId is required" },
        { status: 400 }
      );
    }

    const ai = getGenAI();

    const now = new Date();
    const expireTime = new Date(now.getTime() + 30 * 60 * 1000);
    const newSessionExpireTime = new Date(now.getTime() + 2 * 60 * 1000);

    const tokenResponse = await ai.authTokens.create({
      config: {
        uses: 1,
        expireTime: expireTime.toISOString(),
        newSessionExpireTime: newSessionExpireTime.toISOString(),
        liveConnectConstraints: {
          model: `models/${GEMINI_MODEL}`,
          config: {
            sessionResumption: {},
            temperature: 0.7,
            responseModalities: [Modality.AUDIO],
          },
        },
        httpOptions: { apiVersion: "v1alpha" },
      },
    });

    return NextResponse.json({
      ephemeralToken: tokenResponse.name,
      expiresAt: expireTime.toISOString(),
    });
  } catch (error) {
    console.error("[session/refresh-token] Error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Internal error" },
      { status: 500 }
    );
  }
}