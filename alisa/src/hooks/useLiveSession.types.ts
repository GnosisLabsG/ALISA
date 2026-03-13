// src/hooks/useLiveSession.types.ts

import type { SessionData } from "@/lib/session/store";
import type { SessionLogger } from "@/lib/session/logger";
import type { CanvasBridge } from "@/lib/canvas";
import type { CanvasHandle } from "@/components/session/whiteboard/canvas";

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
  /** Whether the attachment button is visible */
  showAttachmentUI: boolean;
  /** Message shown next to the attachment button */
  attachmentUIMessage: string;
  error: string | null;
  documentUploadStatus: DocumentUploadStatus;
  documentUploadError: string | null;
  whiteboardHideRequested: boolean;
  whiteboardShowRequested: boolean;
  /** Session logger instance — null before session starts */
  logger: SessionLogger | null;
  /** Whether the live camera is currently streaming frames to Gemini */
  cameraActive: boolean;
  /** The raw MediaStream from the camera — feed to a <video> element for preview */
  cameraStream: MediaStream | null;
  /** Canvas bridge instance for programmatic canvas control */
  canvasBridge: CanvasBridge;
  /** Whether the capabilities showcase ring is visible around the orb */
  capabilitiesVisible: boolean;
}

export interface LiveSessionActions {
  startSession: (config: SessionConfig) => Promise<void>;
  connectWithData: (data: SessionData) => Promise<void>;
  endSession: () => void;
  sendText: (text: string) => void;
  removeWhiteboardItem: (id: string) => void;
  clearWhiteboard: () => void;
  /** Dismiss the attachment button */
  dismissAttachmentUI: () => void;
  /**
   * Handle a file selected by the student.
   * Automatically routes based on file type:
   *   - Documents (PDF, DOCX, TXT, MD) → RAG pipeline
   *   - Images (JPEG, PNG, WEBP, GIF) → sent directly to Gemini
   */
  handleAttachment: (file: File) => Promise<void>;
  clearUploadStatus: () => void;
  clearWhiteboardHideRequest: () => void;
  clearWhiteboardShowRequest: () => void;
  notifyWhiteboardState: (open: boolean) => void;
  updateWhiteboardInput: (itemId: string, inputId: string, value: string) => void;
  editWhiteboardContent: (itemId: string, newContent: string) => void;
  /** Start live camera — streams JPEG frames to Gemini at 1 FPS */
  startCamera: (facingMode?: "environment" | "user") => Promise<void>;
  /** Stop live camera and release the stream */
  stopCamera: () => void;
  /** Toggle camera on/off */
  toggleCamera: (facingMode?: "environment" | "user") => Promise<void>;
  /**
   * Connect the Excalidraw canvas handle so AI tool calls can
   * place content blocks, highlights, and annotations directly
   * onto the interactive canvas.
   */
  setCanvasHandle: (handle: CanvasHandle | null) => void;
  /**
   * Notify the snapshot engine that the user modified the canvas.
   * Called by InteractiveWhiteboard's onChange handler.
   * The engine debounces and rate-limits before capturing+sending.
   */
  onCanvasDrawingActivity: (elementCount: number) => void;
  /** Dismiss the capabilities showcase ring */
  dismissCapabilities: () => void;
}

export type UseLiveSessionReturn = LiveSessionState & LiveSessionActions;