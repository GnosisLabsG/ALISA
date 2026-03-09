// src/lib/constants.ts

// Gemini
export const GEMINI_MODEL = "gemini-2.5-flash-native-audio-preview-12-2025";
export const GEMINI_DEFAULT_VOICE = "Puck";
export const GEMINI_API_VERSION = "v1alpha";

// Audio config — mic capture
export const MIC_SAMPLE_RATE = 16000;
export const PLAYBACK_SAMPLE_RATE = 24000;

// Audio config — playback pipeline tuning
// Adjust these to trade latency vs smoothness.
// Higher JITTER_BUFFER_MS = smoother but more delay before first word.
export const SCHEDULE_AHEAD_S = 0.1;            // 100ms lead time before first buffer plays
export const FADE_SAMPLES = 24;                  // ~1ms at 24kHz — gentle fade at speech boundaries
export const JITTER_BUFFER_MS = 150;             // accumulate before starting playback
export const CONSOLIDATION_MS = 100;             // merge samples into ~100ms AudioBuffers
export const SILENCE_TIMEOUT_MS = 150;           // no new audio for this long → flush with fade-out
export const LARGE_GAP_THRESHOLD_S = 0.2;        // >200ms gap → hard-reset scheduling timeline
export const SMALL_GAP_LEAD_S = 0.01;            // 10ms lead for bridging small gaps
export const PLAYBACK_IDLE_TIMEOUT_MS = 5000;    // safety timeout for waitForIdle()

// Audio debug — set to true to see per-chunk scheduling logs
// Can also be toggled at runtime: (window as any).__ALISA_AUDIO_DEBUG = true
export const AUDIO_DEBUG = false;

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