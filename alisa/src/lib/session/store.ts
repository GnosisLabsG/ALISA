// src/lib/session/store.ts
//
// Lightweight in-memory store to pass session config from
// the landing page to the session page during navigation.
// Data lives only for the current page lifecycle.

export interface SessionData {
  sessionId: string;
  ephemeralToken: string;
  model: string;
  systemInstruction: string;
  tools: unknown[];
  voice: string;
  preloadedChunkCount: number;
  sourceNamespace: string;
}

let pendingSession: SessionData | null = null;

export function setPendingSession(data: SessionData) {
  pendingSession = data;
}

export function consumePendingSession(): SessionData | null {
  const data = pendingSession;
  pendingSession = null;
  return data;
}