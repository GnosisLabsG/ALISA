// src/hooks/useLiveSession.types.ts

import type { SessionData } from "@/lib/session/store";
import type { SessionLogger } from "@/lib/session/logger";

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

export interface WhiteboardUserEdit {
  oldText: string;
  newText: string;
  timestamp: number;
}

export interface WhiteboardItem {
  id: string;
  contentType: "markdown" | "latex" | "image" | "table" | "code" | "steps" | "text";
  content: string;
  title?: string;
  addedAt: number;
  inputs?: Record<string, string>;
  locked?: boolean;
  userEdits?: WhiteboardUserEdit[];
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
  whiteboardHideRequested: boolean;
  whiteboardShowRequested: boolean;
  /** Session logger instance — null before session starts */
  logger: SessionLogger | null;
}

export interface LiveSessionActions {
  startSession: (config: SessionConfig) => Promise<void>;
  connectWithData: (data: SessionData) => Promise<void>;
  endSession: () => void;
  sendText: (text: string) => void;
  removeWhiteboardItem: (id: string) => void;
  clearWhiteboard: () => void;
  dismissUploadUI: () => void;
  dismissCameraUI: () => void;
  onImageCaptured: (base64: string, mimeType: string) => void;
  uploadDocument: (file: File) => Promise<void>;
  clearUploadStatus: () => void;
  clearWhiteboardHideRequest: () => void;
  clearWhiteboardShowRequest: () => void;
  notifyWhiteboardState: (open: boolean) => void;
  updateWhiteboardInput: (itemId: string, inputId: string, value: string) => void;
  editWhiteboardContent: (itemId: string, newContent: string) => void;
}

export type UseLiveSessionReturn = LiveSessionState & LiveSessionActions;