// src/lib/gemini/client.ts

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

/**
 * Low-level WebSocket client for Gemini Live API.
 * Handles connection, message framing, and event dispatch.
 *
 * Supports both API key (free plan) and ephemeral token (paid plan) auth.
 * Supports session resumption via resumption handles.
 *
 * Usage:
 *   const client = new GeminiLiveClient(config);
 *   client.on(event => { ... });
 *   await client.connect();
 *   client.sendAudio(base64data);
 *   client.disconnect();
 */
export class GeminiLiveClient {
  private ws: WebSocket | null = null;
  private config: GeminiLiveConfig;
  private handlers: Set<EventHandler> = new Set();
  private _resumptionHandle: string | null = null;
  private _isConnected = false;
  private _lastCloseCode: number | null = null;
  private _lastCloseReason: string | null = null;

  constructor(config: GeminiLiveConfig) {
    this.config = config;
  }

  get isConnected() {
    return this._isConnected;
  }

  /** The most recent resumption handle from the server. */
  get resumptionHandle() {
    return this._resumptionHandle;
  }

  /** The WebSocket close code from the last disconnect. */
  get lastCloseCode() {
    return this._lastCloseCode;
  }

  /** The WebSocket close reason from the last disconnect. */
  get lastCloseReason() {
    return this._lastCloseReason;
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

  /**
   * Connect to Gemini Live API.
   * @param resumptionHandle - Optional handle to resume a previous session.
   */
  async connect(resumptionHandle?: string): Promise<void> {
    // Store the handle if provided (for use in sendSetup)
    if (resumptionHandle) {
      this._resumptionHandle = resumptionHandle;
    }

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
    }
  }

  // --- Send the initial setup message ---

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
      },
    };

    // Voice config
    if (this.config.voice) {
      setup.setup.generationConfig.speechConfig = {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: this.config.voice },
        },
      };
    }

    // System instruction
    if (this.config.systemInstruction) {
      setup.setup.systemInstruction = {
        parts: [{ text: this.config.systemInstruction }],
      };
    }

    // Tools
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
          // Audio data
          if (part.inlineData?.data) {
            const binary = atob(part.inlineData.data);
            const buf = new ArrayBuffer(binary.length);
            const view = new Uint8Array(buf);
            for (let i = 0; i < binary.length; i++) {
              view[i] = binary.charCodeAt(i);
            }
            this.emit({ type: "audio", data: buf });
          }

          // Text content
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
   * Audio must be 16-bit PCM, 16kHz, mono.
   */
  sendAudio(base64Data: string) {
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
   * Use for system notifications (e.g., "document uploaded") or text chat.
   */
  sendText(text: string, role: "user" | "model" = "user") {
    const msg: ClientContentMessage = {
      clientContent: {
        turns: [{ role, parts: [{ text }] }],
        turnComplete: true,
      },
    };
    this.send(msg);
  }

  /**
   * Send a function response back to Gemini after handling a tool call.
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
   * Send an image as user input (e.g., photo of a math problem).
   * @param base64Data - Base64-encoded image data
   * @param mimeType - e.g., "image/jpeg", "image/png"
   * @param text - Optional accompanying text message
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