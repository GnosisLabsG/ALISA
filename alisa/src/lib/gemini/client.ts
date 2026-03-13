// src/lib/gemini/client.ts
//
// Low-level WebSocket client for Gemini Live API.
//
// Reliability features:
//   - Audio gating during tool calls (prevents 1008 policy violations)
//   - Message queuing when tool calls are pending
//   - GoAway handling for proactive reconnection
//   - WebSocket health monitoring: periodic readyState checks +
//     stale connection detection when no messages arrive for too long
//   - Page visibility-aware: immediate health check when tab returns
//   - Fast base64 decode via lookup table (avoids atob + charCodeAt loop)
//   - Context-only updates via sendContextUpdate (prevents duplicate responses)
//   - Tool response size safety net: truncates oversized payloads to prevent
//     FUNCTION_PAYLOAD_TOO_LARGE errors from the Live API
//   - Structured session logging via SessionLogger
//   - VAD tuning: configures end-of-speech sensitivity and silence duration
//     to reduce false turn endings from background noise

import type {
  GeminiLiveConfig,
  GeminiLiveEvent,
  SetupMessage,
  ClientContentMessage,
  RealtimeInputMessage,
  ToolResponseMessage,
  ServerMessage,
} from "./types";
import {
  GEMINI_API_VERSION,
  WS_HEALTH_INTERVAL_MS,
  WS_STALE_TIMEOUT_MS,
  MAX_TOOL_RESPONSE_CHARS,
  VAD_END_SENSITIVITY,
  VAD_SILENCE_DURATION_MS,
} from "@/lib/constants";
import type { SessionLogger } from "@/lib/session/logger";

type EventHandler = (event: GeminiLiveEvent) => void;

const WS_BASE = "wss://generativelanguage.googleapis.com";

export class GeminiLiveClient {
  private ws: WebSocket | null = null;
  private config: GeminiLiveConfig;
  private handlers: Set<EventHandler> = new Set();
  private _resumptionHandle: string | null = null;
  private _isConnected = false;
  private _lastCloseCode: number | null = null;
  private _lastCloseReason: string | null = null;

  // Tool call gating
  private _toolCallCount = 0;
  private _pendingMessages: unknown[] = [];
  private _audioDropCount = 0;

  // Health monitoring
  private _healthInterval: ReturnType<typeof setInterval> | null = null;
  private _lastMessageAt = 0;
  private _visibilityHandler: (() => void) | null = null;

  // Logger
  private logger: SessionLogger | null = null;

  constructor(config: GeminiLiveConfig) {
    this.config = config;
  }

  /** Attach a session logger. Call before connect(). */
  setLogger(logger: SessionLogger) {
    this.logger = logger;
  }

  get isConnected() {
    return this._isConnected;
  }

  get resumptionHandle() {
    return this._resumptionHandle;
  }

  get lastCloseCode() {
    return this._lastCloseCode;
  }

  get lastCloseReason() {
    return this._lastCloseReason;
  }

  get toolCallPending() {
    return this._toolCallCount > 0;
  }

  get isHealthy(): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    if (this._lastMessageAt === 0) return true;
    const elapsed = Date.now() - this._lastMessageAt;
    return elapsed < WS_STALE_TIMEOUT_MS;
  }

  /**
   * Reset the last-message timestamp to now.
   * Called after a successful reconnect to prevent immediate stale detection.
   * Without this, silent resumption (no greeting sent) leaves _lastMessageAt
   * at the setup-complete time, and the health checker flags it as stale
   * within seconds if no user audio triggers a response.
   */
  resetLastMessageTime() {
    this._lastMessageAt = Date.now();
  }

  // --- Event system ---

  on(handler: EventHandler) {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  private emit(event: GeminiLiveEvent) {
    this.handlers.forEach((h) => {
      try {
        h(event);
      } catch (e) {
        console.error("[GeminiLive] Handler error:", e);
      }
    });
  }

  // --- Connection ---

  async connect(resumptionHandle?: string): Promise<void> {
    if (resumptionHandle) {
      this._resumptionHandle = resumptionHandle;
    }

    this._toolCallCount = 0;
    this._pendingMessages = [];
    this._audioDropCount = 0;
    this._lastMessageAt = 0;

    this.logger?.log("ws:connecting", {
      model: this.config.model,
      hasResumptionHandle: !!resumptionHandle,
    });

    return new Promise((resolve, reject) => {
      const wsUrl = `${WS_BASE}/ws/google.ai.generativelanguage.${GEMINI_API_VERSION}.GenerativeService.BidiGenerateContent?key=${this.config.apiKey}`;

      this.ws = new WebSocket(wsUrl);

      this.ws.onopen = () => {
        this.logger?.log("ws:open");
        this.sendSetup(resumptionHandle);
      };

      this.ws.onmessage = (event) => {
        this._lastMessageAt = Date.now();
        this.handleMessage(event.data, resolve);
      };

      this.ws.onerror = () => {
        const err = new Error("WebSocket error");
        this.logger?.log("ws:error", { message: err.message });
        this.emit({ type: "error", error: err });
        reject(err);
      };

      this.ws.onclose = (e) => {
        this._isConnected = false;
        this.forceResetToolCallState();
        this.stopHealthCheck();
        this._lastCloseCode = e.code;
        this._lastCloseReason = e.reason || "Connection closed";

        this.logger?.log("ws:closed", {
          code: e.code,
          reason: e.reason || "Connection closed",
          wasClean: e.wasClean,
        });

        this.emit({
          type: "disconnected",
          reason: e.reason || "Connection closed",
          code: e.code,
        });
      };
    });
  }

  disconnect() {
    this.logger?.log("ws:disconnect-requested");
    this.stopHealthCheck();
    if (this.ws) {
      this.ws.close();
      this.ws = null;
      this._isConnected = false;
      this.forceResetToolCallState();
    }
  }

  // --- Health monitoring ---

  private startHealthCheck() {
    this.stopHealthCheck();

    this._healthInterval = setInterval(() => {
      this.runHealthCheck();
    }, WS_HEALTH_INTERVAL_MS);

    if (typeof document !== "undefined") {
      this._visibilityHandler = () => {
        if (document.visibilityState === "visible") {
          this.logger?.log("health:visibility-check", { trigger: "tab-visible" });
          setTimeout(() => this.runHealthCheck(), 500);
        }
      };
      document.addEventListener("visibilitychange", this._visibilityHandler);
    }
  }

  private stopHealthCheck() {
    if (this._healthInterval) {
      clearInterval(this._healthInterval);
      this._healthInterval = null;
    }
    if (this._visibilityHandler) {
      document.removeEventListener("visibilitychange", this._visibilityHandler);
      this._visibilityHandler = null;
    }
  }

  private runHealthCheck() {
    if (!this._isConnected) return;

    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.logger?.log("health:failed", {
        reason: "socket-not-open",
        readyState: this.ws?.readyState,
      });

      this._isConnected = false;
      this.forceResetToolCallState();
      this.stopHealthCheck();
      this.emit({
        type: "disconnected",
        reason: "WebSocket silently closed (detected by health check)",
        code: this.ws?.readyState === WebSocket.CLOSED ? 1006 : undefined,
      });
      return;
    }

    if (this._lastMessageAt > 0) {
      const elapsed = Date.now() - this._lastMessageAt;
      if (elapsed > WS_STALE_TIMEOUT_MS) {
        this.logger?.log("health:stale", { silentForMs: elapsed });
        this.emit({
          type: "error",
          error: new Error(
            `No messages received for ${Math.floor(elapsed / 1000)}s — connection may be stale`
          ),
        });
      }
    }
  }

  // --- Tool call gating ---

  markToolCallPending() {
    this._toolCallCount++;
    if (this._toolCallCount === 1) {
      this._audioDropCount = 0;
      this.logger?.log("gate:audio-gated", { pendingToolCalls: this._toolCallCount });
    }
  }

  clearToolCallPending() {
    this._toolCallCount = Math.max(0, this._toolCallCount - 1);

    if (this._toolCallCount === 0) {
      this.logger?.log("gate:audio-ungated", {
        droppedFrames: this._audioDropCount,
        flushedMessages: this._pendingMessages.length,
      });
      this._audioDropCount = 0;

      if (this._pendingMessages.length > 0) {
        for (const msg of this._pendingMessages) {
          this.send(msg);
        }
        this._pendingMessages = [];
      }
    }
  }

  forceResetToolCallState() {
    if (this._toolCallCount > 0) {
      this.logger?.log("gate:force-reset", {
        pendingToolCalls: this._toolCallCount,
        droppedFrames: this._audioDropCount,
        queuedMessages: this._pendingMessages.length,
      });
    }
    this._toolCallCount = 0;
    this._audioDropCount = 0;
    this._pendingMessages = [];
  }

  // --- Setup ---

  private sendSetup(resumptionHandle?: string) {
    const setup: SetupMessage = {
      setup: {
        model: `models/${this.config.model}`,
        generationConfig: {
          responseModalities: ["AUDIO"],
          temperature: this.config.temperature ?? 0.7,
        },
        ...(resumptionHandle
          ? { sessionResumption: { handle: resumptionHandle } }
          : { sessionResumption: {} }),
      },
    };

    if (this.config.voice) {
      setup.setup.generationConfig.speechConfig = {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: this.config.voice },
        },
      };
    }

    if (this.config.systemInstruction) {
      setup.setup.systemInstruction = {
        parts: [{ text: this.config.systemInstruction }],
      };
    }

    if (this.config.tools?.length) {
      setup.setup.tools = this.config.tools;
    }

    // VAD tuning: reduce false end-of-speech detections from background noise.
    // LOW end-of-speech sensitivity = requires longer silence before the server
    // considers speech to have ended. Higher silenceDurationMs = waits longer
    // after last speech frame. Both reduce ghost turns where the VAD prematurely
    // ends a turn from ambient noise or brief pauses.
    setup.setup.realtimeInputConfig = {
      automaticActivityDetection: {
        endOfSpeechSensitivity: VAD_END_SENSITIVITY,
        silenceDurationMs: VAD_SILENCE_DURATION_MS,
      },
    };

    this.logger?.log("ws:setup-sent", {
      model: this.config.model,
      voice: this.config.voice,
      hasResumption: !!resumptionHandle,
      toolCount: this.config.tools?.length ?? 0,
      vadEndSensitivity: VAD_END_SENSITIVITY,
      vadSilenceDurationMs: VAD_SILENCE_DURATION_MS,
    });

    this.send(setup);
  }

  // --- Incoming messages ---

  private handleMessage(
    raw: string | ArrayBuffer | Blob,
    onSetupComplete?: (value: void) => void
  ) {
    if (raw instanceof Blob) {
      raw.text().then((text) => this.parseMessage(text, onSetupComplete));
      return;
    }

    if (typeof raw === "string") {
      this.parseMessage(raw, onSetupComplete);
    }
  }

  private parseMessage(
    text: string,
    onSetupComplete?: (value: void) => void
  ) {
    let msg: ServerMessage;
    try {
      msg = JSON.parse(text);
    } catch {
      this.logger?.log("ws:parse-error", { preview: text.slice(0, 200) });
      return;
    }

    // Setup complete
    if (msg.setupComplete) {
      this._isConnected = true;
      this._lastMessageAt = Date.now();
      this.startHealthCheck();
      this.logger?.log("ws:connected");
      this.emit({ type: "connected" });
      onSetupComplete?.();
      return;
    }

    // GoAway
    if (msg.goAway) {
      this.logger?.log("ws:go-away", { timeLeft: msg.goAway.timeLeft });
      this.emit({
        type: "go_away",
        timeLeft: msg.goAway.timeLeft,
      });
    }

    // Session resumption
    if (msg.sessionResumptionUpdate?.newHandle) {
      this._resumptionHandle = msg.sessionResumptionUpdate.newHandle;
      this.logger?.log("ws:resumption-handle", {
        handlePrefix: this._resumptionHandle.slice(0, 20),
      });
      this.emit({
        type: "session_resumption",
        handle: this._resumptionHandle,
      });
    }

    // Tool calls
    if (msg.toolCall) {
      for (const fc of msg.toolCall.functionCalls) {
        this.logger?.log("tool:call-received", {
          id: fc.id,
          name: fc.name,
          argsPreview: JSON.stringify(fc.args).slice(0, 120),
        });
        this.emit({
          type: "tool_call",
          id: fc.id,
          name: fc.name,
          args: fc.args,
        });
      }
      return;
    }

    // Tool call cancellation
    if (msg.toolCallCancellation) {
      this.logger?.log("tool:cancelled", { ids: msg.toolCallCancellation.ids });
      this.emit({
        type: "tool_call_cancelled",
        ids: msg.toolCallCancellation.ids,
      });
      return;
    }

    // Server content
    if (msg.serverContent) {
      const sc = msg.serverContent;

      if (sc.interrupted) {
        this.logger?.log("ai:interrupted");
        this.emit({ type: "interrupted" });
        return;
      }

      if (sc.modelTurn?.parts) {
        for (const part of sc.modelTurn.parts) {
          if (part.inlineData?.data) {
            const buf = decodeBase64ToArrayBuffer(part.inlineData.data);
            this.emit({ type: "audio", data: buf });
          }

          if (part.text) {
            this.logger?.log("ai:text", { preview: part.text.slice(0, 100) });
            this.emit({ type: "text", text: part.text });
          }
        }
      }

      if (sc.turnComplete) {
        this.logger?.log("ai:turn-complete");
        this.emit({ type: "turn_complete" });
      }

      // generationComplete fires BEFORE turnComplete when the model finishes
      // generating content. Useful for detecting empty turns: if generationComplete
      // fires but no audio was emitted, the model generated an empty response.
      if (sc.generationComplete) {
        this.logger?.log("ai:generation-complete");
        this.emit({ type: "generation_complete" });
      }
    }
  }

  // --- Outgoing messages ---

  /**
   * Send an audio chunk to Gemini Live API.
   *
   * Uses the typed `audio` field (not deprecated `mediaChunks`).
   * Audio is gated during tool calls to prevent 1008 policy violations.
   */
  sendAudio(base64Data: string) {
    if (this.toolCallPending) {
      this._audioDropCount++;
      return;
    }

    const msg: RealtimeInputMessage = {
      realtimeInput: {
        audio: {
          mimeType: "audio/pcm;rate=16000",
          data: base64Data,
        },
      },
    };
    this.send(msg);
  }

  /**
   * Send a video frame to Gemini Live API.
   * Frames should be base64-encoded JPEG at ~1 FPS.
   *
   * Uses the typed `video` field (not deprecated `mediaChunks`).
   * Video is gated during tool calls to prevent 1008 policy violations.
   */
  sendVideoFrame(base64Jpeg: string) {
    if (this.toolCallPending) {
      return;
    }

    const msg: RealtimeInputMessage = {
      realtimeInput: {
        video: {
          mimeType: "image/jpeg",
          data: base64Jpeg,
        },
      },
    };
    this.send(msg);
  }

  sendText(text: string, role: "user" | "model" = "user", turnComplete = true) {
    this.logger?.log("send:text", { role, preview: text.slice(0, 80) });

    const msg: ClientContentMessage = {
      clientContent: {
        turns: [{ role, parts: [{ text }] }],
        turnComplete,
      },
    };

    if (this.toolCallPending) {
      this._pendingMessages.push(msg);
      return;
    }

    this.send(msg);
  }

  /**
   * Send a context-only update to inject information into the conversation
   * history without triggering a model response or blocking voice input.
   *
   * Uses a two-step approach:
   *   1. Send user turn with turnComplete: false (injects context, no response)
   *   2. Immediately send turnComplete: true with no turns to release the turn
   *
   * Why two steps:
   *   - turnComplete: false alone BLOCKS all subsequent realtimeInput (audio/video)
   *     from triggering responses — the model waits for turnComplete: true forever.
   *   - turnComplete: true with a user turn TRIGGERS a model response (says "ok").
   *   - The fake model turn approach (role: "model", text: "[acknowledged]")
   *     CRASHES native audio models with 1007 INVALID_ARGUMENT because text
   *     in a model turn contradicts the AUDIO-only response modality.
   *
   * The two-step approach injects context and immediately releases the turn,
   * so voice interaction continues uninterrupted. The model may occasionally
   * acknowledge the context briefly, but won't crash or block.
   *
   * NOTE: This can trigger empty model responses (turn_complete with no audio).
   * The ghost turn detection in useLiveSession handles this by tracking
   * hadAudioInCurrentTurn and skipping context flushes on empty turns.
   */
  sendContextUpdate(text: string) {
    this.logger?.log("send:context", { preview: text.slice(0, 80) });

    // Step 1: Inject context without completing the turn
    const contextMsg: ClientContentMessage = {
      clientContent: {
        turns: [
          { role: "user", parts: [{ text }] },
        ],
        turnComplete: false,
      },
    };

    // Step 2: Release the turn immediately so audio input isn't blocked
    const releaseMsg: ClientContentMessage = {
      clientContent: {
        turns: [],
        turnComplete: true,
      },
    };

    if (this.toolCallPending) {
      this._pendingMessages.push(contextMsg);
      this._pendingMessages.push(releaseMsg);
      return;
    }

    this.send(contextMsg);
    this.send(releaseMsg);
  }

  /**
   * Send a tool/function response back to Gemini.
   *
   * @param id - The function call ID from the tool_call event
   * @param name - The function name
   * @param response - The response payload
   * @param scheduling - For NON_BLOCKING tools: "SILENT", "WHEN_IDLE", or "INTERRUPT"
   */
  sendToolResponse(
    id: string,
    name: string,
    response: Record<string, unknown>,
    scheduling?: "SILENT" | "WHEN_IDLE" | "INTERRUPT"
  ) {
    // Inject scheduling into the response for NON_BLOCKING tools
    const finalResponse = scheduling
      ? { ...response, scheduling }
      : response;

    const serialized = JSON.stringify(finalResponse);
    let safeResponse = finalResponse;

    if (serialized.length > MAX_TOOL_RESPONSE_CHARS) {
      this.logger?.log("tool:response-truncated", {
        name,
        originalSize: serialized.length,
        limit: MAX_TOOL_RESPONSE_CHARS,
      });
      safeResponse = truncateToolResponse(finalResponse, MAX_TOOL_RESPONSE_CHARS);
    }

    this.logger?.log("tool:response-sent", {
      id,
      name,
      size: JSON.stringify(safeResponse).length,
      scheduling: scheduling || "blocking",
    });

    const msg: ToolResponseMessage = {
      toolResponse: {
        functionResponses: [{ id, name, response: safeResponse }],
      },
    };
    this.send(msg);
  }

  sendImage(base64Data: string, mimeType: string, text?: string) {
    this.logger?.log("send:image", { mimeType, hasText: !!text });

    const parts: ClientContentMessage["clientContent"]["turns"][0]["parts"] = [
      { inlineData: { mimeType, data: base64Data } },
    ];
    if (text) parts.push({ text });

    const msg: ClientContentMessage = {
      clientContent: {
        turns: [{ role: "user", parts }],
        turnComplete: true,
      },
    };

    if (this.toolCallPending) {
      this._pendingMessages.push(msg);
      return;
    }

    this.send(msg);
  }

  // --- Internal send ---

  private send(data: unknown) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.logger?.log("send:failed", { reason: "ws-not-open" });
      return;
    }
    this.ws.send(JSON.stringify(data));
  }
}

// -----------------------------------------------
// Tool response truncation safety net
// -----------------------------------------------

function truncateToolResponse(
  response: Record<string, unknown>,
  maxChars: number
): Record<string, unknown> {
  const clone = { ...response };

  const stringFields: { key: string; len: number }[] = [];
  for (const [key, val] of Object.entries(clone)) {
    if (typeof val === "string") {
      stringFields.push({ key, len: val.length });
    }
  }
  stringFields.sort((a, b) => b.len - a.len);

  for (const field of stringFields) {
    const currentSize = JSON.stringify(clone).length;
    if (currentSize <= maxChars) break;

    const overshoot = currentSize - maxChars;
    const val = clone[field.key] as string;
    const newLen = Math.max(200, val.length - overshoot - 50);
    clone[field.key] = val.slice(0, newLen) + "\n...[truncated to fit response limit]";
  }

  return clone;
}

// -----------------------------------------------
// Fast base64 → ArrayBuffer decoder
// -----------------------------------------------

const B64_LOOKUP = new Uint8Array(128);
const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
for (let i = 0; i < B64_CHARS.length; i++) {
  B64_LOOKUP[B64_CHARS.charCodeAt(i)] = i;
}

function decodeBase64ToArrayBuffer(base64: string): ArrayBuffer {
  let len = base64.length;
  while (len > 0 && base64[len - 1] === "=") len--;

  const byteLen = (len * 3) >>> 2;
  const bytes = new Uint8Array(byteLen);

  let j = 0;
  for (let i = 0; i < len; i += 4) {
    const a = B64_LOOKUP[base64.charCodeAt(i)];
    const b = i + 1 < len ? B64_LOOKUP[base64.charCodeAt(i + 1)] : 0;
    const c = i + 2 < len ? B64_LOOKUP[base64.charCodeAt(i + 2)] : 0;
    const d = i + 3 < len ? B64_LOOKUP[base64.charCodeAt(i + 3)] : 0;

    bytes[j++] = (a << 2) | (b >> 4);
    if (j < byteLen) bytes[j++] = ((b & 0x0f) << 4) | (c >> 2);
    if (j < byteLen) bytes[j++] = ((c & 0x03) << 6) | d;
  }

  return bytes.buffer;
}