// src/hooks/useLiveSession.types.ts

import type { SessionData } from "@/lib/session/store";

export type SessionStatus =
  | "idle"
  | "starting"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "error"
  | "ended";

export type AISpeakingState = "idle" | "speaking" | "thinking";

export type DocumentUploadStatus =
  | null
  | "uploading"
  | "converting"
  | "indexing"
  | "done"
  | "error";

export interface WhiteboardItem {
  id: string;
  contentType: "latex" | "image" | "table" | "code" | "steps" | "text";
  content: string;
  title?: string;
  addedAt: number;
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
  whiteboard: WhiteboardItem[];
  showUploadUI: boolean;
  uploadUIMessage: string;
  showCameraUI: boolean;
  cameraUIMessage: string;
  error: string | null;
  documentUploadStatus: DocumentUploadStatus;
  documentUploadError: string | null;
}

export interface LiveSessionActions {
  startSession: (config: SessionConfig) => Promise<void>;
  connectWithData: (data: SessionData) => Promise<void>;
  endSession: () => void;
  sendText: (text: string) => void;
  /** Remove a single whiteboard item by id */
  removeWhiteboardItem: (id: string) => void;
  /** Clear all whiteboard items */
  clearWhiteboard: () => void;
  dismissUploadUI: () => void;
  dismissCameraUI: () => void;
  onDocumentUploaded: (summary: string) => void;
  onImageCaptured: (base64: string, mimeType: string) => void;
  uploadDocument: (file: File) => Promise<void>;
  clearUploadStatus: () => void;
}

export type UseLiveSessionReturn = LiveSessionState & LiveSessionActions;