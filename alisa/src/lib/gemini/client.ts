// src/lib/gemini/client.ts
//
// Low-level WebSocket client for Gemini Live API.
//
// Key reliability features:
//   - Audio gating: mic audio is silently dropped while a tool call
//     is pending. Gemini rejects realtimeInput during that window
//     and responds with a 1008 policy violation if it receives any.
//   - Message queuing: sendText() calls during a pending tool call
//     are buffered and flushed after the tool response is sent.
//   - GoAway handling: the server sends a goAway message before
//     the 10-min connection limit; we surface it so the session
//     layer can reconnect proactively.

import type {
  GeminiLiveConfig,
  GeminiLiveEvent,
  SetupMessage,
  ClientContentMessage,
  RealtimeInputMessage,
  ToolResponseMessage,
  ServerMessage,
} from "./types";
import { GEMINI_API_VERSION } from "@/lib/constants";

type EventHandler = (event: GeminiLiveEvent) => void;

const WS_BASE = "wss://generativelanguage.googleapis.com";

// Context window compression config — keeps sessions alive longer.
// Trigger at 100k tokens, compress down to 50k.
const COMPRESSION_TRIGGER_TOKENS = 100_000;
const COMPRESSION_TARGET_TOKENS = 50_000;

export class GeminiLiveClient {
  private ws: WebSocket | null = null;
  private config: GeminiLiveConfig;
  private handlers: Set<EventHandler> = new Set();
  private _resumptionHandle: string | null = null;
  private _isConnected = false;
  private _lastCloseCode: number | null = null;
  private _lastCloseReason: string | null = null;

  // --- Tool call gating state ---
  // Counter instead of boolean — supports multiple concurrent tool calls.
  // Audio stays gated until ALL pending tool calls have resolved.
  private _toolCallCount = 0;
  private _pendingMessages: unknown[] = [];
  private _audioDropCount = 0;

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

  /** Whether any tool call is currently being processed. */
  get toolCallPending() {
    return this._toolCallCount > 0;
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

    // Reset gating state on new connection
    this._toolCallCount = 0;
    this._pendingMessages = [];
    this._audioDropCount = 0;

    return new Promise((resolve, reject) => {
      const wsUrl = `${WS_BASE}/ws/google.ai.generativelanguage.${GEMINI_API_VERSION}.GenerativeService.BidiGenerateContent?key=${this.config.apiKey}`;

      this.ws = new WebSocket(wsUrl);

      this.ws.onopen = () => {
        this.sendSetup(resumptionHandle);
      };

      this.ws.onmessage = (event) => {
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
    if (this.ws) {
      this.ws.close();
      this.ws = null;
      this._isConnected = false;
      this.forceResetToolCallState();
    }
  }

  // --- Tool call gating ---

  /**
   * Mark that a tool call is being processed. Increments the counter.
   * While any tool calls are pending:
   *   - sendAudio() calls are silently dropped (prevents 1008 crashes)
   *   - sendText() calls are queued and flushed after ALL resolve
   */
  markToolCallPending() {
    this._toolCallCount++;
    if (this._toolCallCount === 1) {
      this._audioDropCount = 0;
      console.log("[GeminiLive] Tool call pending — gating audio input");
    }
  }

  /**
   * Decrement the tool call counter. When it reaches zero,
   * flush any queued messages and re-enable audio.
   * Call this AFTER sendToolResponse().
   */
  clearToolCallPending() {
    this._toolCallCount = Math.max(0, this._toolCallCount - 1);

    if (this._toolCallCount === 0) {
      if (this._audioDropCount > 0) {
        console.log(
          `[GeminiLive] All tool calls resolved — dropped ${this._audioDropCount} audio frames`
        );
      }
      this._audioDropCount = 0;

      // Flush queued messages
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

  /**
   * Force-clear all pending tool calls. Used when Gemini cancels
   * tool calls (e.g. user interrupted) or on disconnect.
   */
  forceResetToolCallState() {
    this._toolCallCount = 0;
    this._audioDropCount = 0;
    this._pendingMessages = [];
  }

  // --- Setup message ---

  private sendSetup(resumptionHandle?: string) {
    const setup: SetupMessage = {
      setup: {
        model: `models/${this.config.model}`,
        generationConfig: {
          responseModalities: ["AUDIO"],
          temperature: this.config.temperature ?? 0.7,
        },
        sessionResumption: resumptionHandle
          ? { handle: resumptionHandle }
          : {},
        // Enable context window compression for longer sessions
        contextWindowCompression: {
          triggerTokens: COMPRESSION_TRIGGER_TOKENS,
          slidingWindow: {
            targetTokens: COMPRESSION_TARGET_TOKENS,
          },
        },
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

  // --- Incoming message handling ---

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

    // Setup complete
    if (msg.setupComplete) {
      this._isConnected = true;
      this.emit({ type: "connected" });
      onSetupComplete?.();
      return;
    }

    // GoAway — server is about to close the connection
    if (msg.goAway) {
      console.warn(
        `[GeminiLive] GoAway received — connection closing in ${msg.goAway.timeLeft}`
      );
      this.emit({
        type: "go_away",
        timeLeft: msg.goAway.timeLeft,
      });
      // Don't return — there may be other fields in the same message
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

    // Server content (audio, text, turn events)
    if (msg.serverContent) {
      const sc = msg.serverContent;

      if (sc.interrupted) {
        this.emit({ type: "interrupted" });
        return;
      }

      if (sc.modelTurn?.parts) {
        for (const part of sc.modelTurn.parts) {
          if (part.inlineData?.data) {
            const binary = atob(part.inlineData.data);
            const buf = new ArrayBuffer(binary.length);
            const view = new Uint8Array(buf);
            for (let i = 0; i < binary.length; i++) {
              view[i] = binary.charCodeAt(i);
            }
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

  /**
   * Send raw PCM audio data as base64.
   * GATED: silently dropped while a tool call is pending.
   */
  sendAudio(base64Data: string) {
    if (this.toolCallPending) {
      this._audioDropCount++;
      return; // Drop audio — Gemini rejects realtimeInput during tool calls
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

  /**
   * Send a text message as user input.
   * QUEUED: if a tool call is pending, the message is buffered
   * and sent after the tool response.
   */
  sendText(text: string, role: "user" | "model" = "user") {
    const msg: ClientContentMessage = {
      clientContent: {
        turns: [{ role, parts: [{ text }] }],
        turnComplete: true,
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
   * Send a function response back to Gemini after handling a tool call.
   * NOT gated — this is what Gemini is waiting for.
   */
  sendToolResponse(
    id: string,
    name: string,
    response: Record<string, unknown>
  ) {
    const msg: ToolResponseMessage = {
      toolResponse: {
        functionResponses: [{ id, name, response }],
      },
    };
    this.send(msg);
  }

  /**
   * Send an image as user input.
   * QUEUED: if a tool call is pending, buffered until after.
   */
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