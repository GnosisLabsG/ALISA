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
export const ECHO_SUPPRESSION_THRESHOLD = 0.04;

// Audio debug
export const AUDIO_DEBUG = false;

// WebSocket health monitoring
export const WS_HEALTH_INTERVAL_MS = 10_000;
export const WS_STALE_TIMEOUT_MS = 120_000;

// Keepalive: send a silent audio frame to prevent idle disconnects.
// Gemini Live API doesn't send pings during silence, so we must
// keep the connection warm from the client side.
export const WS_KEEPALIVE_INTERVAL_MS = 20_000;

// RAG config
export const PRELOAD_CHUNK_COUNT = 10;
export const SEARCH_CHUNK_COUNT = 5;

// Auto-reconnect
export const MAX_RECONNECT_ATTEMPTS = 3;
export const RECONNECT_BASE_DELAY_MS = 1000;
export const RECONNECT_CODES = [1000, 1007, 1008, 1011];

// Tool call safety
export const TOOL_CALL_TIMEOUT_MS = 15_000;

// Google Cloud Storage (replaces Supabase Storage)
export const GCS_BUCKET = process.env.GCS_BUCKET_NAME || "alisa-documents";

// Document upload
export const EMBEDDING_BATCH_SIZE = 50;
export const PINECONE_UPSERT_BATCH_SIZE = 100;
export const MAX_UPLOAD_SIZE_MB = 50;

// Attachment config — unified upload (documents + images)
export const ATTACHMENT_DOCUMENT_TYPES: Record<string, string> = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "text/plain": "txt",
  "text/markdown": "md",
};

export const ATTACHMENT_IMAGE_TYPES: Record<string, string> = {
  "image/jpeg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

export const MAX_IMAGE_SIZE_MB = 10;

export const ATTACHMENT_ACCEPT = ".pdf,.docx,.txt,.md,image/*";

// Gemini tool response size limits
export const MAX_TOOL_RESPONSE_CHARS = 10_000;
export const MAX_SEARCH_CHUNK_CHARS = 1_800;
export const MAX_WHITEBOARD_SERIALIZED_CHARS = 8_000;
export const MAX_WHITEBOARD_ITEM_SERIALIZED_CHARS = 1_500;
export const MAX_SYSTEM_INSTRUCTION_CONTEXT_CHARS = 15_000;

// Camera config
export const CAMERA_FPS = 1;
export const CAMERA_FRAME_WIDTH = 640;
export const CAMERA_JPEG_QUALITY = 0.7;
export const CAMERA_FACING_MODE = "environment";

// Ghost turn loop prevention
export const MAX_CONSECUTIVE_EMPTY_TURNS = 2;

// Reconnect cooldown
export const RECONNECT_COOLDOWN_MS = 8000;

// VAD tuning
export const VAD_END_SENSITIVITY = "END_SENSITIVITY_LOW";
export const VAD_SILENCE_DURATION_MS = 300;