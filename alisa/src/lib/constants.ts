// src/lib/constants.ts

// Gemini
export const GEMINI_MODEL = "gemini-2.5-flash-native-audio-preview-12-2025";
export const GEMINI_DEFAULT_VOICE = "Puck";
export const GEMINI_API_VERSION = "v1alpha";

// Audio config — mic capture
export const MIC_SAMPLE_RATE = 16000;
export const PLAYBACK_SAMPLE_RATE = 24000;

// Audio config — playback pipeline tuning
export const SCHEDULE_AHEAD_S = 0.1;
export const FADE_SAMPLES = 24;
export const JITTER_BUFFER_MS = 150;
export const CONSOLIDATION_MS = 100;
export const SILENCE_TIMEOUT_MS = 150;
export const LARGE_GAP_THRESHOLD_S = 0.2;
export const SMALL_GAP_LEAD_S = 0.01;
export const PLAYBACK_IDLE_TIMEOUT_MS = 5000;

// Audio config — accumulator backpressure
// Cap prevents unbounded memory growth if Gemini sends faster than playback.
// 5 seconds of audio at 48kHz = ~240k samples — safe upper bound.
export const MAX_ACCUMULATOR_MS = 5000;

// Audio debug
export const AUDIO_DEBUG = false;

// WebSocket health monitoring
// How often to check WebSocket readyState (ms)
export const WS_HEALTH_INTERVAL_MS = 5000;
// If no message received for this long during an active session, consider stale (ms)
export const WS_STALE_TIMEOUT_MS = 30_000;

// RAG config
export const PRELOAD_CHUNK_COUNT = 10;
export const SEARCH_CHUNK_COUNT = 5;

// Auto-reconnect on 1008/1011 + normal closure
export const MAX_RECONNECT_ATTEMPTS = 3;
export const RECONNECT_BASE_DELAY_MS = 1000;
export const RECONNECT_CODES = [1000, 1008, 1011];

// Tool call safety
export const TOOL_CALL_TIMEOUT_MS = 15_000;

// Document upload
export const SUPABASE_BUCKET = "documents";
export const EMBEDDING_BATCH_SIZE = 50;
export const PINECONE_UPSERT_BATCH_SIZE = 100;
export const MAX_UPLOAD_SIZE_MB = 50;