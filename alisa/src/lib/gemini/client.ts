// src/lib/gemini/client.ts
//
// Low-level WebSocket client for Gemini Live API.
//
// Reliability features:
//   - Audio gating during tool calls (prevents 1008 policy violations)
//   - Message queuing when tool calls are pending
//   - GoAway handling for proactive reconnection
//   - WebSocket health monitoring: periodic readyState checks +
//     stale connection detection when no messages arrive for too long.
//     Catches silently dead sockets (common on mobile network switches).
//   - Page visibility-aware: immediate health check when tab returns
//     from background, catching connections killed by the OS.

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
} from "@/lib/constants";

type EventHandler = (event: GeminiLiveEvent) => void;

const WS_BASE = "wss://generativelanguage.googleapis.com";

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

  /**
   * Check if the WebSocket is in a healthy state.
   * Returns false if the socket is closed/closing or if no messages
   * have been received for longer than the stale timeout.
   */
  get isHealthy(): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    if (this._lastMessageAt === 0) return true; // just connected, no messages yet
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

    // Reset state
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

  /**
   * Start periodic WebSocket health checks.
   * Called automatically after setup completes.
   *
   * Checks:
   * 1. readyState — catches sockets that silently closed (mobile network switch)
   * 2. Stale timeout — catches sockets that are "open" but receiving nothing
   *
   * Also installs a visibilitychange listener for an immediate check
   * when the user returns to the tab.
   */
  private startHealthCheck() {
    this.stopHealthCheck();

    this._healthInterval = setInterval(() => {
      this.runHealthCheck();
    }, WS_HEALTH_INTERVAL_MS);

    // Immediate health check when tab becomes visible again
    if (typeof document !== "undefined") {
      this._visibilityHandler = () => {
        if (document.visibilityState === "visible") {
          console.log("[GeminiLive] Tab visible — running health check");
          // Small delay to let the browser re-establish network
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

    // Check 1: readyState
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

    // Check 2: stale connection (no messages for too long)
    // Only check if we've received at least one message before
    if (this._lastMessageAt > 0) {
      const elapsed = Date.now() - this._lastMessageAt;
      if (elapsed > WS_STALE_TIMEOUT_MS) {
        console.warn(
          `[GeminiLive] Health check: no messages for ${(elapsed / 1000).toFixed(0)}s — connection may be stale`
        );
        // Don't force-disconnect yet — emit a warning event.
        // The session hook can decide whether to reconnect.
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
        sessionResumption: resumptionHandle
          ? { handle: resumptionHandle }
          : {},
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