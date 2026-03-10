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
} from "@/lib/constants";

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

  constructor(config: GeminiLiveConfig) {
    this.config = config;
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

    return new Promise((resolve, reject) => {
      const wsUrl = `${WS_BASE}/ws/google.ai.generativelanguage.${GEMINI_API_VERSION}.GenerativeService.BidiGenerateContent?key=${this.config.apiKey}`;

      this.ws = new WebSocket(wsUrl);

      this.ws.onopen = () => {
        this.sendSetup(resumptionHandle);
      };

      this.ws.onmessage = (event) => {
        this._lastMessageAt = Date.now();
        this.handleMessage(event.data, resolve);
      };

      this.ws.onerror = () => {
        const err = new Error("WebSocket error");
        this.emit({ type: "error", error: err });
        reject(err);
      };

      this.ws.onclose = (e) => {
        this._isConnected = false;
        this.forceResetToolCallState();
        this.stopHealthCheck();
        this._lastCloseCode = e.code;
        this._lastCloseReason = e.reason || "Connection closed";
        this.emit({
          type: "disconnected",
          reason: e.reason || "Connection closed",
          code: e.code,
        });
      };
    });
  }

  disconnect() {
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
          console.log("[GeminiLive] Tab visible — running health check");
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
      console.warn(
        `[GeminiLive] Health check: socket not open (readyState: ${this.ws?.readyState})`
      );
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
        console.warn(
          `[GeminiLive] Health check: no messages for ${(elapsed / 1000).toFixed(0)}s — connection may be stale`
        );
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
      console.log("[GeminiLive] Tool call pending — gating audio input");
    }
  }

  clearToolCallPending() {
    this._toolCallCount = Math.max(0, this._toolCallCount - 1);

    if (this._toolCallCount === 0) {
      if (this._audioDropCount > 0) {
        console.log(
          `[GeminiLive] All tool calls resolved — dropped ${this._audioDropCount} audio frames`
        );
      }
      this._audioDropCount = 0;

      if (this._pendingMessages.length > 0) {
        console.log(
          `[GeminiLive] Flushing ${this._pendingMessages.length} queued message(s)`
        );
        for (const msg of this._pendingMessages) {
          this.send(msg);
        }
        this._pendingMessages = [];
      }
    } else {
      console.log(
        `[GeminiLive] Tool call resolved, ${this._toolCallCount} still pending`
      );
    }
  }

  forceResetToolCallState() {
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
      console.warn(
        "[GeminiLive] Failed to parse message:",
        text.slice(0, 200)
      );
      return;
    }

    // Setup complete — start health monitoring
    if (msg.setupComplete) {
      this._isConnected = true;
      this._lastMessageAt = Date.now();
      this.startHealthCheck();
      this.emit({ type: "connected" });
      onSetupComplete?.();
      return;
    }

    // GoAway
    if (msg.goAway) {
      console.warn(
        `[GeminiLive] GoAway received — connection closing in ${msg.goAway.timeLeft}`
      );
      this.emit({
        type: "go_away",
        timeLeft: msg.goAway.timeLeft,
      });
    }

    // Session resumption
    if (msg.sessionResumptionUpdate?.newHandle) {
      this._resumptionHandle = msg.sessionResumptionUpdate.newHandle;
      this.emit({
        type: "session_resumption",
        handle: this._resumptionHandle,
      });
    }

    // Tool calls
    if (msg.toolCall) {
      for (const fc of msg.toolCall.functionCalls) {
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
            this.emit({ type: "text", text: part.text });
          }
        }
      }

      if (sc.turnComplete) {
        this.emit({ type: "turn_complete" });
      }
    }
  }

  // --- Outgoing messages ---

  sendAudio(base64Data: string) {
    if (this.toolCallPending) {
      this._audioDropCount++;
      return;
    }

    const msg: RealtimeInputMessage = {
      realtimeInput: {
        mediaChunks: [
          {
            mimeType: "audio/pcm;rate=16000",
            data: base64Data,
          },
        ],
      },
    };
    this.send(msg);
  }

  sendText(text: string, role: "user" | "model" = "user", turnComplete = true) {
    const msg: ClientContentMessage = {
      clientContent: {
        turns: [{ role, parts: [{ text }] }],
        turnComplete,
      },
    };

    if (this.toolCallPending) {
      console.log(
        `[GeminiLive] Queuing sendText during tool call: "${text.slice(0, 60)}..."`
      );
      this._pendingMessages.push(msg);
      return;
    }

    this.send(msg);
  }

  /**
   * Send a context-only update that should NOT trigger a spoken response.
   *
   * Strategy: send as a completed user+model exchange so Gemini ingests
   * the context without treating it as a new user turn that needs a reply.
   *
   * Use for: whiteboard state, upload events, edit notifications.
   */
  sendContextUpdate(text: string) {
    const msg: ClientContentMessage = {
      clientContent: {
        turns: [
          { role: "user", parts: [{ text }] },
          { role: "model", parts: [{ text: "[acknowledged]" }] },
        ],
        turnComplete: true,
      },
    };

    if (this.toolCallPending) {
      console.log(
        `[GeminiLive] Queuing context update during tool call: "${text.slice(0, 60)}..."`
      );
      this._pendingMessages.push(msg);
      return;
    }

    this.send(msg);
  }

  /**
   * Send a tool response back to Gemini.
   * Includes a safety net: if the serialized payload exceeds
   * MAX_TOOL_RESPONSE_CHARS, the largest string fields are
   * truncated to prevent FUNCTION_PAYLOAD_TOO_LARGE errors.
   */
  sendToolResponse(
    id: string,
    name: string,
    response: Record<string, unknown>
  ) {
    const serialized = JSON.stringify(response);
    let safeResponse = response;

    if (serialized.length > MAX_TOOL_RESPONSE_CHARS) {
      console.warn(
        `[GeminiLive] Tool response "${name}" too large (${serialized.length} chars), truncating`
      );
      safeResponse = truncateToolResponse(response, MAX_TOOL_RESPONSE_CHARS);
    }

    const msg: ToolResponseMessage = {
      toolResponse: {
        functionResponses: [{ id, name, response: safeResponse }],
      },
    };
    this.send(msg);
  }

  sendImage(base64Data: string, mimeType: string, text?: string) {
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
      console.log("[GeminiLive] Queuing sendImage during tool call");
      this._pendingMessages.push(msg);
      return;
    }

    this.send(msg);
  }

  // --- Internal send ---

  private send(data: unknown) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      console.warn("[GeminiLive] Cannot send, WebSocket not open");
      return;
    }
    this.ws.send(JSON.stringify(data));
  }
}

// -----------------------------------------------
// Tool response truncation safety net
//
// Walks the response object and truncates the largest string
// fields until the total serialized size fits under the limit.
// -----------------------------------------------

function truncateToolResponse(
  response: Record<string, unknown>,
  maxChars: number
): Record<string, unknown> {
  const clone = { ...response };

  // Find all string fields and sort by length (largest first)
  const stringFields: { key: string; len: number }[] = [];
  for (const [key, val] of Object.entries(clone)) {
    if (typeof val === "string") {
      stringFields.push({ key, len: val.length });
    }
  }
  stringFields.sort((a, b) => b.len - a.len);

  // Progressively truncate the largest field until we fit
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
//
// Uses Uint8Array + lookup table instead of atob() + charCodeAt loop.
// ~3-5x faster on the hot path (called 10+ times/sec during speech).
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