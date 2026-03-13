// src/lib/gemini/types.ts

export interface GeminiLiveConfig {
  model: string;
  /** Ephemeral token (paid plan) or raw API key (free plan) */
  apiKey: string;
  systemInstruction?: string;
  tools?: Tool[];
  voice?: string;
  temperature?: number;
}

// --- Tool Types ---

export interface FunctionDeclaration {
  name: string;
  description: string;
  /**
   * Controls whether the function blocks the conversation while executing.
   * - undefined / omitted: blocking (default) — conversation pauses until response
   * - "NON_BLOCKING": conversation continues while function executes in background
   *
   * For NON_BLOCKING functions, include `scheduling` in the FunctionResponse
   * to control what happens when the result arrives:
   * - "INTERRUPT": stop speaking and process result immediately
   * - "WHEN_IDLE": process result after current response finishes
   * - "SILENT": absorb result silently for later use
   */
  behavior?: "NON_BLOCKING";
  parameters?: {
    type: string;
    properties: Record<string, {
      type: string;
      description?: string;
      enum?: string[];
    }>;
    required?: string[];
  };
}

export interface Tool {
  functionDeclarations?: FunctionDeclaration[];
  googleSearch?: Record<string, never>;
}

// --- Blob type used across messages ---

export interface Blob {
  mimeType: string;
  data: string; // base64
}

// --- Client → Server Messages ---

export interface SetupMessage {
  setup: {
    model: string;
    generationConfig: {
      responseModalities: string[];
      speechConfig?: {
        voiceConfig?: {
          prebuiltVoiceConfig?: { voiceName: string };
        };
      };
      temperature?: number;
    };
    systemInstruction?: { parts: { text: string }[] };
    tools?: Tool[];
    sessionResumption?: { handle?: string } | Record<string, never>;
    realtimeInputConfig?: {
      automaticActivityDetection?: {
        disabled?: boolean;
        startOfSpeechSensitivity?: string;
        endOfSpeechSensitivity?: string;
        prefixPaddingMs?: number;
        silenceDurationMs?: number;
      };
    };
    // NOTE: contextWindowCompression intentionally removed.
    // It causes INVALID_ARGUMENT errors and premature audio cutoffs
    // with native audio models (gemini-2.5-flash-native-audio-preview).
    // See: https://github.com/google-gemini/live-api-web-console/issues/117
  };
}

export interface ClientContentMessage {
  clientContent: {
    turns: {
      role: string;
      parts: (
        | { text: string }
        | { inlineData: { mimeType: string; data: string } }
      )[];
    }[];
    turnComplete: boolean;
  };
}

/**
 * Realtime input message for streaming audio, video, and text.
 *
 * Uses the new typed fields (`audio`, `video`, `text`) instead of
 * the deprecated `mediaChunks` array. The typed fields give the server
 * explicit modality information and are the recommended approach as of
 * v1beta (March 2026).
 *
 * Only ONE of the media fields should be set per message.
 */
export interface RealtimeInputMessage {
  realtimeInput: {
    /** @deprecated Use `audio`, `video`, or `text` instead. */
    mediaChunks?: Blob[];
    /** Typed audio input stream */
    audio?: Blob;
    /** Typed video input stream (JPEG frames) */
    video?: Blob;
    /** Typed text input stream */
    text?: string;
    /** Signals end of audio stream (e.g. mic turned off) */
    audioStreamEnd?: boolean;
  };
}

export interface ToolResponseMessage {
  toolResponse: {
    functionResponses: {
      id: string;
      name: string;
      response: Record<string, unknown>;
    }[];
  };
}

// --- Server → Client Messages ---

export interface ServerContent {
  modelTurn?: {
    parts: {
      text?: string;
      inlineData?: { mimeType: string; data: string };
      functionCall?: { id: string; name: string; args: Record<string, unknown> };
    }[];
  };
  turnComplete?: boolean;
  /**
   * Signals that the model has finished generating content for this turn.
   * Fires BEFORE turnComplete. Useful for distinguishing real completions
   * from empty/ghost turns — if generationComplete fires but no audio
   * was received, the model generated an empty response server-side.
   */
  generationComplete?: boolean;
  interrupted?: boolean;
}

export interface ToolCallMessage {
  toolCall: {
    functionCalls: {
      id: string;
      name: string;
      args: Record<string, unknown>;
    }[];
  };
}

export interface GoAwayMessage {
  timeLeft: string; // e.g. "30s"
}

export interface ServerMessage {
  setupComplete?: Record<string, unknown>;
  serverContent?: ServerContent;
  toolCall?: ToolCallMessage["toolCall"];
  toolCallCancellation?: { ids: string[] };
  sessionResumptionUpdate?: { newHandle: string };
  goAway?: GoAwayMessage;
}

// --- Event Types ---

export type GeminiLiveEvent =
  | { type: "connected" }
  | { type: "disconnected"; reason?: string; code?: number }
  | { type: "audio"; data: ArrayBuffer }
  | { type: "text"; text: string }
  | { type: "interrupted" }
  | { type: "turn_complete" }
  | { type: "generation_complete" }
  | { type: "tool_call"; id: string; name: string; args: Record<string, unknown> }
  | { type: "tool_call_cancelled"; ids: string[] }
  | { type: "error"; error: Error }
  | { type: "session_resumption"; handle: string }
  | { type: "go_away"; timeLeft: string };