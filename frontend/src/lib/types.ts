// ============================================
// WebSocket message types (Backend ↔ Frontend)
// ============================================

// --- Frontend → Backend ---

export interface SessionStartMessage {
  type: "session_start";
  document_id?: string | null;
  namespace?: string | null;
}

export interface SessionEndMessage {
  type: "session_end";
}

export interface TextMessage {
  type: "text_message";
  text: string;
}

export interface ImageUploadMessage {
  type: "image_upload";
  image_base64: string;
  mime_type: string;
}

export type ClientMessage =
  | SessionStartMessage
  | SessionEndMessage
  | TextMessage
  | ImageUploadMessage;

// --- Backend → Frontend ---

export interface SessionReadyEvent {
  type: "session_ready";
  message: string;
}

export interface SessionErrorEvent {
  type: "session_error";
  error: string;
}

export interface AISpeakingEvent {
  type: "ai_speaking";
  started: boolean;
}

export interface AIThinkingEvent {
  type: "ai_thinking";
}

export interface TranscriptionEvent {
  type: "transcription";
  text: string;
  source: "user" | "model";
}

export interface WhiteboardElement {
  type: "heading" | "text" | "latex" | "image" | "table" | "step";
  content: string;
  step_number?: number;
}

export interface WhiteboardUpdateEvent {
  type: "whiteboard_update";
  title: string;
  elements: WhiteboardElement[];
}

export interface WhiteboardClearEvent {
  type: "whiteboard_clear";
}

export interface ShowUploadEvent {
  type: "show_upload";
  upload_type: "document" | "image" | "any";
  message: string;
}

export interface UploadProcessingEvent {
  type: "upload_processing";
  status: "converting" | "chunking" | "ready" | "error";
  message: string;
}

export type ServerEvent =
  | SessionReadyEvent
  | SessionErrorEvent
  | AISpeakingEvent
  | AIThinkingEvent
  | TranscriptionEvent
  | WhiteboardUpdateEvent
  | WhiteboardClearEvent
  | ShowUploadEvent
  | UploadProcessingEvent;

// ============================================
// Application state types
// ============================================

export type SessionStatus =
  | "idle"          // No session, showing launcher
  | "preparing"     // Pre-loading context
  | "connecting"    // Connecting to Gemini
  | "active"        // Live session running
  | "error";        // Something went wrong

export type AIState =
  | "idle"          // Waiting for user
  | "listening"     // User is speaking
  | "thinking"      // Processing / RAG retrieval
  | "speaking";     // AI is responding

export interface Document {
  id: string;
  name: string;
  file_type: string;
  status: "completed" | "processing" | "error";
  namespace: string;
}

export interface TranscriptEntry {
  text: string;
  source: "user" | "model";
  timestamp: number;
}