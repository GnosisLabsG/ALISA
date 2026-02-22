// src/hooks/useLiveSession.types.ts

import type { SessionData } from "@/lib/session/store";

export type SessionStatus =
  | "idle"        // Not started
  | "starting"    // Calling /api/session/start
  | "connecting"  // WebSocket connecting to Gemini
  | "connected"   // Live and talking
  | "reconnecting"// Token refresh / session resume
  | "error"       // Something went wrong
  | "ended";      // Session closed

export type AISpeakingState =
  | "idle"        // Not speaking
  | "speaking"    // Audio playing
  | "thinking";   // Processing / tool call in progress

export type DocumentUploadStatus =
  | null          // No upload in progress
  | "uploading"   // Sending file to server
  | "converting"  // Modal: PDF/DOCX → Markdown
  | "indexing"    // Embedding + Pinecone upsert
  | "done"        // Finished successfully
  | "error";      // Something failed

export interface WhiteboardContent {
  contentType: "latex" | "image" | "table" | "code" | "steps";
  content: string;
  title?: string;
}

export interface SessionConfig {
  documentIds?: string[];
  sourceNamespace: string;
  voice?: string;
}

export interface DocumentUploadResult {
  documentId: string;
  fileName: string;
  title: string;
  chunkCount: number;
}

export interface LiveSessionState {
  status: SessionStatus;
  aiState: AISpeakingState;
  micLevel: number;
  transcript: string[];
  whiteboard: WhiteboardContent | null;
  showUploadUI: boolean;
  uploadUIMessage: string;
  showCameraUI: boolean;
  cameraUIMessage: string;
  error: string | null;
  documentUploadStatus: DocumentUploadStatus;
  documentUploadError: string | null;
}

export interface LiveSessionActions {
  /** Full start — calls /api/session/start, then connects */
  startSession: (config: SessionConfig) => Promise<void>;
  /** Connect using pre-fetched session data (skips API call) */
  connectWithData: (data: SessionData) => Promise<void>;
  endSession: () => void;
  sendText: (text: string) => void;
  dismissWhiteboard: () => void;
  dismissUploadUI: () => void;
  dismissCameraUI: () => void;
  onDocumentUploaded: (summary: string) => void;
  onImageCaptured: (base64: string, mimeType: string) => void;
  /** Upload a document mid-session (full pipeline) */
  uploadDocument: (file: File) => Promise<void>;
  /** Reset upload state after error or completion */
  clearUploadStatus: () => void;
}

export type UseLiveSessionReturn = LiveSessionState & LiveSessionActions;