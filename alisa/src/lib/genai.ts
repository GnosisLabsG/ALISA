// src/lib/genai.ts
//
// Shared Google GenAI SDK client (singleton).
// Used across server routes for session management, model validation,
// and ephemeral token generation.
//
// The SDK handles authentication and provides typed access to
// Gemini models, Live API configuration, and token management.

import { GoogleGenAI } from "@google/genai";

let client: GoogleGenAI | null = null;

/**
 * Get the shared GoogleGenAI client instance.
 * Initializes with the GOOGLE_API_KEY environment variable.
 */
export function getGenAI(): GoogleGenAI {
  if (!client) {
    const apiKey = process.env.GOOGLE_API_KEY;
    if (!apiKey) {
      throw new Error("GOOGLE_API_KEY is not configured");
    }
    client = new GoogleGenAI({ apiKey });
  }
  return client;
}