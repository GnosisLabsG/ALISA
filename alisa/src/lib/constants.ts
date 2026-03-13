// src/lib/constants.ts

// Gemini
export const GEMINI_MODEL = "gemini-2.5-flash-native-audio-preview-12-2025";
export const GEMINI_DEFAULT_VOICE = "Puck";
export const GEMINI_API_VERSION = "v1beta";

// Audio config — mic capture
export const MIC_SAMPLE_RATE = 16000;
export const PLAYBACK_SAMPLE_RATE = 24000;

// Audio config — playback pipeline tuning
export const SCHEDULE_AHEAD_S = 0.1;
export const FADE_SAMPLES = 24;
export const JITTER_BUFFER_MS = 150;
export const CONSOLIDATION_MS = 100;
export const SILENCE_TIMEOUT_MS = 300;
export const LARGE_GAP_THRESHOLD_S = 0.2;
export const SMALL_GAP_LEAD_S = 0.01;
export const PLAYBACK_IDLE_TIMEOUT_MS = 5000;

// Audio config — accumulator backpressure
export const MAX_ACCUMULATOR_MS = 5000;

// Audio config — echo suppression
// RMS energy threshold for mic frames during AI speech.
// Frames below this are considered echo/noise and silently dropped.
// Real human speech into a mic is typically 0.1–0.5+ RMS.
// Speaker echo bouncing back is typically 0.02–0.06 RMS.
// Threshold of 0.04 is forgiving — normal conversational volume passes easily,
// while quiet speaker echo (0.01–0.03) still gets filtered.
export const ECHO_SUPPRESSION_THRESHOLD = 0.04;

// Audio debug
export const AUDIO_DEBUG = false;

// WebSocket health monitoring
export const WS_HEALTH_INTERVAL_MS = 5000;
export const WS_STALE_TIMEOUT_MS = 30_000;

// RAG config
export const PRELOAD_CHUNK_COUNT = 10;
export const SEARCH_CHUNK_COUNT = 5;

// Auto-reconnect on known retryable close codes:
//   1000 = normal closure (GoAway graceful)
//   1007 = invalid payload (transient INVALID_ARGUMENT from Gemini)
//   1008 = policy violation (tool call race condition)
//   1011 = unexpected condition
export const MAX_RECONNECT_ATTEMPTS = 3;
export const RECONNECT_BASE_DELAY_MS = 1000;
export const RECONNECT_CODES = [1000, 1007, 1008, 1011];

// Tool call safety
export const TOOL_CALL_TIMEOUT_MS = 15_000;

// Document upload
export const SUPABASE_BUCKET = "documents";
export const EMBEDDING_BATCH_SIZE = 50;
export const PINECONE_UPSERT_BATCH_SIZE = 100;
export const MAX_UPLOAD_SIZE_MB = 50;

// Attachment config — unified upload (documents + images)
// Supported document types → routed to RAG pipeline
export const ATTACHMENT_DOCUMENT_TYPES: Record<string, string> = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "text/plain": "txt",
  "text/markdown": "md",
};

// Supported image types → routed directly to Gemini via sendImage
export const ATTACHMENT_IMAGE_TYPES: Record<string, string> = {
  "image/jpeg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

// Max image size for direct send to Gemini (inline data limit is 20MB total request)
// We cap at 10MB to leave room for the rest of the request payload.
export const MAX_IMAGE_SIZE_MB = 10;

// File input accept string for the unified attachment button
export const ATTACHMENT_ACCEPT = ".pdf,.docx,.txt,.md,image/*";

// Gemini tool response size limits
// The Live API rejects payloads above ~15KB. We stay well under.
export const MAX_TOOL_RESPONSE_CHARS = 10_000;
export const MAX_SEARCH_CHUNK_CHARS = 1_800;
export const MAX_WHITEBOARD_SERIALIZED_CHARS = 8_000;
export const MAX_WHITEBOARD_ITEM_SERIALIZED_CHARS = 1_500;
export const MAX_SYSTEM_INSTRUCTION_CONTEXT_CHARS = 15_000;

// Camera config
export const CAMERA_FPS = 1; // Gemini processes at 1 FPS — don't send more
export const CAMERA_FRAME_WIDTH = 640; // Downscale to this width (maintains aspect ratio)
export const CAMERA_JPEG_QUALITY = 0.7; // JPEG quality (0-1) — 0.7 ≈ 30-50KB per frame
export const CAMERA_FACING_MODE = "environment"; // "environment" = back camera, "user" = front

// Ghost turn loop prevention
// After this many consecutive turn_complete events with zero audio,
// stop flushing context to break the feedback loop.
// The sendContextUpdate two-step (turnComplete:false → turnComplete:true) can
// trigger empty model responses, each emitting turn_complete. Without this guard,
// each empty turn_complete flushes queued context → triggers another empty turn.
export const MAX_CONSECUTIVE_EMPTY_TURNS = 2;

// Reconnect cooldown — minimum time (ms) after a successful reconnect
// before the health checker is allowed to trigger another one.
// Prevents the stale→reconnect→stale rapid cycle that occurs when
// silent resumption succeeds but no messages flow for WS_STALE_TIMEOUT_MS.
export const RECONNECT_COOLDOWN_MS = 8000;

// VAD tuning — reduce false end-of-speech detections from background noise.
// LOW sensitivity = requires longer silence / more confident speech-end signal.
// Higher silenceDurationMs = waits longer after speech stops before ending the turn.
// These reduce ghost turns caused by the server's VAD prematurely ending turns.
export const VAD_END_SENSITIVITY = "END_SENSITIVITY_LOW";
export const VAD_SILENCE_DURATION_MS = 300;