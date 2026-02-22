// src/lib/constants.ts

// Gemini
export const GEMINI_MODEL = "gemini-2.5-flash-native-audio-preview-12-2025";
export const GEMINI_DEFAULT_VOICE = "Puck";
export const GEMINI_API_VERSION = "v1alpha";

// Audio config
export const MIC_SAMPLE_RATE = 16000;
export const PLAYBACK_SAMPLE_RATE = 24000;

// RAG config
export const PRELOAD_CHUNK_COUNT = 20;
export const SEARCH_CHUNK_COUNT = 5;

// Document upload
export const SUPABASE_BUCKET = "documents";
export const EMBEDDING_BATCH_SIZE = 50;
export const PINECONE_UPSERT_BATCH_SIZE = 100;
export const MAX_UPLOAD_SIZE_MB = 50;