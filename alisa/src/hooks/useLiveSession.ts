// src/hooks/useLiveSession.ts
//
// Core session hook for managing the Gemini Live connection.
//
// Reliability features:
//   - Audio gating during tool calls (prevents 1008 crashes)
//   - Tool call timeout with error fallback
//   - GoAway proactive reconnection
//   - Deferred idle: aiState stays "speaking" until audio fully drains
//   - Visibility-aware: checks connection health when tab returns
//   - WebSocket health monitoring via client.isHealthy
//   - Context message queue: system notifications are queued during AI
//     speech and flushed as context-only updates (prevents duplicate responses)
//   - Capture gating: mic frames dropped during AI playback to prevent
//     echo from triggering false barge-ins
//   - Turn-complete dedup: ignores rapid duplicate turn_complete events
//
// Performance features:
//   - Deduped aiState: only triggers React re-render on actual change
//   - Throttled micLevel: quantized to 0.05 steps (~8 re-renders/sec vs 60)

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { GeminiLiveClient } from "@/lib/gemini";
import type { GeminiLiveEvent, Tool } from "@/lib/gemini";
import { AudioEngine, VolumeMonitor } from "@/lib/audio";
import type { SessionData } from "@/lib/session/store";
import type {
  SessionConfig,
  LiveSessionState,
  UseLiveSessionReturn,
  WhiteboardItem,
  DocumentUploadStatus,
} from "./useLiveSession.types";
import {
  MAX_RECONNECT_ATTEMPTS,
  RECONNECT_BASE_DELAY_MS,
  RECONNECT_CODES,
  TOOL_CALL_TIMEOUT_MS,
} from "@/lib/constants";

// Minimum interval between turn_complete events to be considered distinct.
// If two arrive within this window with no new user input in between,
// the second is treated as a duplicate and ignored.
const TURN_COMPLETE_DEDUP_MS = 600;

// -----------------------------------------------
// Whiteboard serializer
// -----------------------------------------------

function serializeWhiteboard(items: WhiteboardItem[]): string {
  if (items.length === 0) return "The whiteboard is empty.";

  return items
    .map((item, i) => {
      const label = `Section ${i + 1}`;
      const id = `[id: ${item.id}]`;
      const title = item.title ? ` — "${item.title}"` : "";

      let body: string;
      if (item.contentType === "image") {
        body = `[Image: ${item.content}]`;
      } else {
        body = item.content;
      }

      const inputs = item.inputs;
      if (inputs && Object.keys(inputs).length > 0) {
        const locked = item.locked ? " (LOCKED)" : " (editable)";
        const inputLines = Object.entries(inputs)
          .map(
            ([inputId, value]) =>
              `  - Input "${inputId}": "${value || "(empty)"}"`
          )
          .join("\n");
        body += `\n\n[Student inputs${locked}:\n${inputLines}\n]`;
      }

      if (item.userEdits && item.userEdits.length > 0) {
        body += `\n\n[Edited by student ${item.userEdits.length} time(s)]`;
      }

      return `${label} ${id}${title}:\n${body}`;
    })
    .join("\n\n---\n\n");
}

// -----------------------------------------------
// Tool call timeout helper
// -----------------------------------------------

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Tool call "${label}" timed out after ${ms}ms`));
    }, ms);

    promise.then(
      (val) => { clearTimeout(timer); resolve(val); },
      (err) => { clearTimeout(timer); reject(err); }
    );
  });
}

// -----------------------------------------------
// Hook
// -----------------------------------------------

export function useLiveSession(): UseLiveSessionReturn {
  // --- State ---
  const [status, setStatus] = useState<LiveSessionState["status"]>("idle");
  const [aiState, setAiState] = useState<LiveSessionState["aiState"]>("idle");
  const [micLevel, setMicLevel] = useState(0);
  const [transcript, setTranscript] = useState<string[]>([]);
  const [whiteboard, setWhiteboard] = useState<WhiteboardItem[]>([]);
  const [showUploadUI, setShowUploadUI] = useState(false);
  const [uploadUIMessage, setUploadUIMessage] = useState("");
  const [showCameraUI, setShowCameraUI] = useState(false);
  const [cameraUIMessage, setCameraUIMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [documentUploadStatus, setDocumentUploadStatus] =
    useState<DocumentUploadStatus>(null);
  const [documentUploadError, setDocumentUploadError] = useState<
    string | null
  >(null);
  const [whiteboardHideRequested, setWhiteboardHideRequested] = useState(false);
  const [whiteboardShowRequested, setWhiteboardShowRequested] = useState(false);

  // --- Refs ---
  const clientRef = useRef<GeminiLiveClient | null>(null);
  const audioRef = useRef<AudioEngine | null>(null);
  const volumeRef = useRef<VolumeMonitor | null>(null);
  const sessionIdRef = useRef<string>("");
  const namespaceRef = useRef<string>("");
  const statusRef = useRef<LiveSessionState["status"]>("idle");
  const whiteboardRef = useRef<WhiteboardItem[]>([]);
  const uploadDismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const whiteboardOpenRef = useRef(false);

  // Queue for context-only messages (whiteboard state, uploads, edits).
  // These are flushed when aiState returns to "idle" to avoid
  // triggering duplicate spoken responses from Gemini.
  const pendingContextQueue = useRef<string[]>([]);

  // Turn-complete deduplication: timestamp of last processed turn_complete.
  // If another arrives within TURN_COMPLETE_DEDUP_MS without new user
  // input in between, it's ignored as a duplicate.
  const lastTurnCompleteAt = useRef(0);
  const hadUserInputSinceLastTurn = useRef(false);

  // Ref-backed aiState: avoids redundant React re-renders.
  const aiStateRef = useRef<LiveSessionState["aiState"]>("idle");
  const setAiStateDeduped = useCallback((next: LiveSessionState["aiState"]) => {
    if (aiStateRef.current !== next) {
      aiStateRef.current = next;
      setAiState(next);
    }
  }, []);

  // Reconnection
  const reconnectAttemptRef = useRef(0);
  const isReconnectingRef = useRef(false);
  const sessionDataRef = useRef<{
    model: string;
    apiKey: string;
    systemInstruction: string;
    tools: unknown[];
    voice: string;
  } | null>(null);

  const goAwayReconnectRef = useRef(false);

  // Deferred idle
  const turnCompleteRef = useRef(false);

  // Throttled mic level: avoids 60fps React re-renders from VolumeMonitor.
  const lastMicLevelRef = useRef(0);
  const setMicLevelThrottled = useCallback((raw: number) => {
    const quantized = Math.round(raw * 20) / 20;
    if (quantized !== lastMicLevelRef.current) {
      lastMicLevelRef.current = quantized;
      setMicLevel(quantized);
    }
  }, []);

  // Visibility-aware reconnection
  const visibilityHandlerRef = useRef<(() => void) | null>(null);

  // Keep refs in sync
  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    whiteboardRef.current = whiteboard;
  }, [whiteboard]);

  // --- Cleanup on unmount ---
  useEffect(() => {
    return () => {
      isReconnectingRef.current = false;
      goAwayReconnectRef.current = false;
      clientRef.current?.disconnect();
      audioRef.current?.destroy();
      volumeRef.current?.stop();
      if (uploadDismissTimerRef.current)
        clearTimeout(uploadDismissTimerRef.current);
      if (visibilityHandlerRef.current) {
        document.removeEventListener("visibilitychange", visibilityHandlerRef.current);
        visibilityHandlerRef.current = null;
      }
    };
  }, []);

  // --- Upload UI helpers ---

  const showUploadButtonRef = useRef((message: string) => {
    if (uploadDismissTimerRef.current)
      clearTimeout(uploadDismissTimerRef.current);
    setShowUploadUI(true);
    setUploadUIMessage(message);
  });

  const hideUploadButtonRef = useRef(() => {
    if (uploadDismissTimerRef.current) {
      clearTimeout(uploadDismissTimerRef.current);
      uploadDismissTimerRef.current = null;
    }
    setShowUploadUI(false);
    setUploadUIMessage("");
  });

  // -----------------------------------------------
  // Capture gating helpers
  // -----------------------------------------------

  /**
   * Gate mic capture — frames are silently dropped at the AudioEngine level.
   * The mic stream stays alive so VolumeMonitor still works.
   */
  const gateMicCapture = useCallback(() => {
    audioRef.current?.setCaptureGated(true);
  }, []);

  /**
   * Ungate mic capture — frames resume flowing to Gemini.
   */
  const ungateMicCapture = useCallback(() => {
    audioRef.current?.setCaptureGated(false);
  }, []);

  // -----------------------------------------------
  // Context message queue helpers
  // -----------------------------------------------

  const flushContextQueue = useCallback(() => {
    const client = clientRef.current;
    if (!client || pendingContextQueue.current.length === 0) return;

    const messages = pendingContextQueue.current.splice(0);
    console.log(`[useLiveSession] Flushing ${messages.length} queued context message(s)`);

    for (const text of messages) {
      client.sendContextUpdate(text);
    }
  }, []);

  const queueContextMessage = useCallback((text: string) => {
    const client = clientRef.current;
    if (!client || statusRef.current !== "connected") return;

    if (aiStateRef.current === "idle") {
      client.sendContextUpdate(text);
    } else {
      pendingContextQueue.current.push(text);
      console.log(
        `[useLiveSession] Queued context message (${pendingContextQueue.current.length} pending): "${text.slice(0, 60)}..."`
      );
    }
  }, []);

  // -----------------------------------------------
  // Transition to idle (shared logic)
  // -----------------------------------------------

  /**
   * Central place for all "AI is now idle" transitions.
   * Ungates mic, flushes context queue, updates state.
   */
  const transitionToIdle = useCallback(() => {
    setAiStateDeduped("idle");
    ungateMicCapture();
    flushContextQueue();
  }, [setAiStateDeduped, ungateMicCapture, flushContextQueue]);

  // -----------------------------------------------
  // Tool call handler
  // -----------------------------------------------

  const handleToolCall = useCallback(
    async (id: string, name: string, args: Record<string, unknown>) => {
      const client = clientRef.current;
      if (!client) return;

      client.markToolCallPending();
      setAiStateDeduped("thinking");

      try {
        await withTimeout(
          executeToolCall(client, id, name, args),
          TOOL_CALL_TIMEOUT_MS,
          name
        );
      } catch (err) {
        console.error(`[useLiveSession] Tool call "${name}" failed:`, err);
        try {
          client.sendToolResponse(id, name, {
            error:
              err instanceof Error
                ? err.message
                : "Tool call failed unexpectedly",
          });
        } catch {
          console.error("[useLiveSession] Failed to send error tool response");
        }
      } finally {
        client.clearToolCallPending();
      }
    },
    [setAiStateDeduped]
  );

  // -----------------------------------------------
  // Tool execution
  // -----------------------------------------------

  async function executeToolCall(
    client: GeminiLiveClient,
    id: string,
    name: string,
    args: Record<string, unknown>
  ): Promise<void> {
    switch (name) {
      case "search_knowledge_base": {
        const res = await fetch("/api/session/search-knowledge", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            query: args.query as string,
            sessionId: sessionIdRef.current,
            namespace: namespaceRef.current,
          }),
        });
        const data = await res.json();

        if (data.chunks?.length) {
          const formatted = data.chunks
            .map(
              (c: { index: number; heading: string; content: string }) =>
                `[Result ${c.index} — ${c.heading}]\n${c.content}`
            )
            .join("\n\n---\n\n");

          client.sendToolResponse(id, name, {
            results: formatted,
            count: data.chunks.length,
            note:
              "Use these results to answer the student. If results contain " +
              "image URLs, embed them in your whiteboard markdown with ![alt](url). " +
              "If results contain LaTeX, include it naturally with $ or $$ delimiters.",
          });
        } else {
          client.sendToolResponse(id, name, {
            results: "",
            count: 0,
            note: "No relevant information found in the knowledge base.",
          });
        }
        break;
      }

      case "add_to_whiteboard": {
        const newItem: WhiteboardItem = {
          id: `wb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          contentType: "markdown",
          content: args.content as string,
          title: args.title as string | undefined,
          addedAt: Date.now(),
        };

        setWhiteboard((prev) => [...prev, newItem]);
        whiteboardOpenRef.current = true;

        const currentCount = whiteboardRef.current.length + 1;
        client.sendToolResponse(id, name, {
          displayed: true,
          itemId: newItem.id,
          totalItems: currentCount,
        });
        break;
      }

      case "edit_whiteboard_item": {
        const itemId = args.itemId as string;
        const oldText = args.oldText as string;
        const newText = args.newText as string;

        const items = whiteboardRef.current;
        const target = items.find((item) => item.id === itemId);

        if (!target) {
          client.sendToolResponse(id, name, {
            success: false,
            error: `Item not found: "${itemId}". Use get_whiteboard_contents to see current item IDs.`,
          });
          break;
        }

        if (!target.content.includes(oldText)) {
          client.sendToolResponse(id, name, {
            success: false,
            error: `Text not found in item "${itemId}". The oldText must match exactly (case-sensitive). Use get_whiteboard_contents to see the exact content.`,
          });
          break;
        }

        const updatedContent = target.content.replace(oldText, newText);

        setWhiteboard((prev) =>
          prev.map((item) =>
            item.id === itemId ? { ...item, content: updatedContent } : item
          )
        );

        client.sendToolResponse(id, name, {
          success: true,
          itemId,
          note:
            newText === ""
              ? `Removed "${oldText.slice(0, 50)}${oldText.length > 50 ? "..." : ""}" from the section.`
              : `Replaced text in section. The whiteboard has been updated.`,
        });
        break;
      }

      case "remove_whiteboard_item": {
        const itemId = args.itemId as string;
        const items = whiteboardRef.current;
        const target = items.find((item) => item.id === itemId);

        if (!target) {
          client.sendToolResponse(id, name, {
            success: false,
            error: `Item not found: "${itemId}". Use get_whiteboard_contents to see current item IDs.`,
          });
          break;
        }

        setWhiteboard((prev) => prev.filter((item) => item.id !== itemId));

        const remaining = whiteboardRef.current.length - 1;
        client.sendToolResponse(id, name, {
          success: true,
          removedItemId: itemId,
          remainingItems: remaining,
        });
        break;
      }

      case "highlight_whiteboard": {
        const itemId = args.itemId as string;
        const targetText = args.targetText as string;
        const style = args.style as string;

        const items = whiteboardRef.current;
        const target = items.find((item) => item.id === itemId);

        if (!target) {
          client.sendToolResponse(id, name, {
            success: false,
            error: `Item not found: "${itemId}". Use get_whiteboard_contents to see current item IDs.`,
          });
          break;
        }

        if (!target.content.includes(targetText)) {
          client.sendToolResponse(id, name, {
            success: false,
            error: `Text not found in item "${itemId}". The targetText must match exactly.`,
          });
          break;
        }

        let wrapped: string;
        switch (style) {
          case "highlight":
            wrapped = `==${targetText}==`;
            break;
          case "red":
            wrapped = `<span style="color:#ef4444">${targetText}</span>`;
            break;
          case "green":
            wrapped = `<span style="color:#22c55e">${targetText}</span>`;
            break;
          case "blue":
            wrapped = `<span style="color:#3b82f6">${targetText}</span>`;
            break;
          case "underline":
            wrapped = `<u>${targetText}</u>`;
            break;
          default:
            wrapped = `==${targetText}==`;
        }

        const highlightedContent = target.content.replace(targetText, wrapped);

        setWhiteboard((prev) =>
          prev.map((item) =>
            item.id === itemId
              ? { ...item, content: highlightedContent }
              : item
          )
        );

        client.sendToolResponse(id, name, {
          success: true,
          itemId,
          style,
          note: `Applied "${style}" styling to the target text.`,
        });
        break;
      }

      case "get_user_inputs": {
        const itemId = args.itemId as string;
        const items = whiteboardRef.current;
        const target = items.find((item) => item.id === itemId);

        if (!target) {
          client.sendToolResponse(id, name, {
            success: false,
            error: `Item not found: "${itemId}". Use get_whiteboard_contents to see current item IDs.`,
          });
          break;
        }

        const inputs = target.inputs || {};
        const inputCount = Object.keys(inputs).length;
        const filledCount = Object.values(inputs).filter(
          (v) => v.trim().length > 0
        ).length;

        client.sendToolResponse(id, name, {
          success: true,
          itemId,
          locked: target.locked || false,
          inputs,
          inputCount,
          filledCount,
          note:
            inputCount === 0
              ? "This section has no input zones."
              : `${filledCount}/${inputCount} inputs filled.`,
        });
        break;
      }

      case "lock_inputs": {
        const itemId = args.itemId as string;
        const items = whiteboardRef.current;
        const target = items.find((item) => item.id === itemId);

        if (!target) {
          client.sendToolResponse(id, name, {
            success: false,
            error: `Item not found: "${itemId}". Use get_whiteboard_contents to see current item IDs.`,
          });
          break;
        }

        if (target.locked) {
          client.sendToolResponse(id, name, {
            success: true,
            itemId,
            note: "Inputs were already locked.",
            inputs: target.inputs || {},
          });
          break;
        }

        setWhiteboard((prev) =>
          prev.map((item) =>
            item.id === itemId ? { ...item, locked: true } : item
          )
        );

        const inputs = target.inputs || {};
        client.sendToolResponse(id, name, {
          success: true,
          itemId,
          locked: true,
          inputs,
          note: "All input zones are now locked. The student can no longer edit their answers.",
        });
        break;
      }

      case "unlock_inputs": {
        const itemId = args.itemId as string;
        const items = whiteboardRef.current;
        const target = items.find((item) => item.id === itemId);

        if (!target) {
          client.sendToolResponse(id, name, {
            success: false,
            error: `Item not found: "${itemId}". Use get_whiteboard_contents to see current item IDs.`,
          });
          break;
        }

        if (!target.locked) {
          client.sendToolResponse(id, name, {
            success: true,
            itemId,
            note: "Inputs were already unlocked.",
          });
          break;
        }

        setWhiteboard((prev) =>
          prev.map((item) =>
            item.id === itemId ? { ...item, locked: false } : item
          )
        );

        client.sendToolResponse(id, name, {
          success: true,
          itemId,
          locked: false,
          inputs: target.inputs || {},
          note: "All input zones are now unlocked. The student can edit their answers again.",
        });
        break;
      }

      case "get_whiteboard_contents": {
        const serialized = serializeWhiteboard(whiteboardRef.current);
        client.sendToolResponse(id, name, {
          totalItems: whiteboardRef.current.length,
          panelOpen: whiteboardOpenRef.current,
          contents: serialized,
        });
        break;
      }

      case "clear_whiteboard": {
        const count = whiteboardRef.current.length;
        setWhiteboard([]);
        client.sendToolResponse(id, name, {
          cleared: true,
          itemsRemoved: count,
        });
        break;
      }

      case "hide_whiteboard": {
        whiteboardOpenRef.current = false;
        setWhiteboardHideRequested(true);
        client.sendToolResponse(id, name, {
          hidden: true,
          note: "Whiteboard panel closed. Items are preserved and will reappear when reopened.",
        });
        break;
      }

      case "open_whiteboard": {
        whiteboardOpenRef.current = true;
        setWhiteboardShowRequested(true);
        client.sendToolResponse(id, name, {
          opened: true,
          itemCount: whiteboardRef.current.length,
          note:
            whiteboardRef.current.length > 0
              ? `Whiteboard panel opened with ${whiteboardRef.current.length} existing item(s).`
              : "Whiteboard panel opened. It is currently empty.",
        });
        break;
      }

      case "show_upload_ui": {
        showUploadButtonRef.current(
          (args.message as string) || "Upload a document"
        );
        client.sendToolResponse(id, name, { displayed: true });
        break;
      }

      case "hide_upload_ui": {
        hideUploadButtonRef.current();
        client.sendToolResponse(id, name, { dismissed: true });
        break;
      }

      case "show_camera_ui": {
        setShowCameraUI(true);
        setCameraUIMessage(
          (args.message as string) || "Take a photo or upload an image"
        );
        client.sendToolResponse(id, name, { displayed: true });
        break;
      }

      default: {
        console.warn(`[useLiveSession] Unknown tool call: ${name}`);
        client.sendToolResponse(id, name, {
          error: `Unknown function: ${name}`,
        });
      }
    }
  }

  // -----------------------------------------------
  // GoAway reconnect
  // -----------------------------------------------

  const handleGoAwayReconnect = useCallback(async () => {
    const data = sessionDataRef.current;
    const client = clientRef.current;
    if (!data || !client || goAwayReconnectRef.current) return;

    if (client.toolCallPending) {
      console.log(
        "[useLiveSession] GoAway received but tool call pending — deferring reconnect"
      );
      setTimeout(() => handleGoAwayReconnect(), 2000);
      return;
    }

    goAwayReconnectRef.current = true;
    const handle = client.resumptionHandle;

    console.log(
      "[useLiveSession] GoAway — proactively reconnecting with handle:",
      handle?.slice(0, 20)
    );

    try {
      client.disconnect();

      const newClient = new GeminiLiveClient({
        model: data.model,
        apiKey: data.apiKey,
        systemInstruction: data.systemInstruction,
        tools: data.tools as Tool[],
        voice: data.voice,
        temperature: 0.7,
      });

      newClient.on(handleEventRef.current);
      clientRef.current = newClient;

      await newClient.connect(handle || undefined);

      if (audioRef.current) {
        audioRef.current.stopMic();
        audioRef.current.flush();
        turnCompleteRef.current = false;

        await audioRef.current.waitForIdle(5000);

        await audioRef.current.startMic((base64) => {
          newClient.sendAudio(base64);
        });

        if (audioRef.current.context && audioRef.current.micSourceNode) {
          volumeRef.current?.stop();
          const vol = new VolumeMonitor();
          vol.start(
            audioRef.current.context,
            audioRef.current.micSourceNode,
            setMicLevelThrottled
          );
          volumeRef.current = vol;
        }
      }

      console.log("[useLiveSession] GoAway reconnect succeeded");
    } catch (err) {
      console.error("[useLiveSession] GoAway reconnect failed:", err);
    } finally {
      goAwayReconnectRef.current = false;
    }
  }, [setMicLevelThrottled]);

  // -----------------------------------------------
  // Auto-reconnect
  // -----------------------------------------------

  const attemptReconnect = useCallback(async () => {
    const data = sessionDataRef.current;
    const client = clientRef.current;
    if (!data || !client) return;

    const handle = client.resumptionHandle;
    const attempt = reconnectAttemptRef.current;

    if (attempt >= MAX_RECONNECT_ATTEMPTS) {
      isReconnectingRef.current = false;
      setStatus("error");
      setError(
        "Connection lost after multiple retries. Please click Try Again."
      );
      return;
    }

    isReconnectingRef.current = true;
    reconnectAttemptRef.current = attempt + 1;
    const delay = RECONNECT_BASE_DELAY_MS * Math.pow(2, attempt);

    console.log(
      `[useLiveSession] Auto-reconnect attempt ${attempt + 1}/${MAX_RECONNECT_ATTEMPTS} in ${delay}ms`
    );

    setStatus("reconnecting");
    setError(null);

    await new Promise((r) => setTimeout(r, delay));
    if (statusRef.current === "ended" || !isReconnectingRef.current) return;

    try {
      clientRef.current?.disconnect();
      turnCompleteRef.current = false;

      const newClient = new GeminiLiveClient({
        model: data.model,
        apiKey: data.apiKey,
        systemInstruction: data.systemInstruction,
        tools: data.tools as Tool[],
        voice: data.voice,
        temperature: 0.7,
      });

      newClient.on(handleEventRef.current);
      clientRef.current = newClient;

      await newClient.connect(handle || undefined);

      if (handle) {
        newClient.sendContextUpdate(
          "[SYSTEM: Connection was briefly interrupted. Continue the conversation naturally where you left off.]"
        );
      } else {
        newClient.sendText(
          "[SYSTEM: Session reconnected. Greet the student briefly and let them know you're ready to continue.]"
        );
      }

      await waitForTurnComplete(newClient, 15000);

      if (audioRef.current) {
        audioRef.current.stopMic();
        audioRef.current.flush();

        await audioRef.current.waitForIdle(5000);

        await audioRef.current.startMic((base64) => {
          newClient.sendAudio(base64);
        });

        if (audioRef.current.context && audioRef.current.micSourceNode) {
          volumeRef.current?.stop();
          const vol = new VolumeMonitor();
          vol.start(
            audioRef.current.context,
            audioRef.current.micSourceNode,
            setMicLevelThrottled
          );
          volumeRef.current = vol;
        }
      }

      reconnectAttemptRef.current = 0;
      isReconnectingRef.current = false;
    } catch (err) {
      console.error(
        `[useLiveSession] Reconnect attempt ${attempt + 1} failed:`,
        err
      );
    }
  }, [setMicLevelThrottled]);

  // -----------------------------------------------
  // Event handler
  // -----------------------------------------------

  const handleEvent = useCallback(
    (event: GeminiLiveEvent) => {
      switch (event.type) {
        case "connected":
          setStatus("connected");
          setError(null);
          break;

        case "disconnected": {
          const code = event.code;
          const isRetryable =
            code !== undefined && RECONNECT_CODES.includes(code);
          const wasEnded = statusRef.current === "ended";
          const alreadyReconnecting = isReconnectingRef.current;
          const wasGoAway = goAwayReconnectRef.current;

          if (wasEnded || wasGoAway) break;

          if (isRetryable && !alreadyReconnecting) {
            attemptReconnect();
          } else if (!alreadyReconnecting) {
            if (event.reason?.includes("health check") && !alreadyReconnecting) {
              attemptReconnect();
            } else {
              setStatus("error");
              setError(event.reason || "Disconnected");
            }
          }
          break;
        }

        case "audio":
          setAiStateDeduped("speaking");
          turnCompleteRef.current = false;
          // Gate mic capture while AI is speaking to prevent echo
          gateMicCapture();
          audioRef.current?.playAudio(event.data);
          break;

        case "text":
          setTranscript((prev) => [...prev, event.text]);
          break;

        case "interrupted":
          turnCompleteRef.current = false;
          audioRef.current?.flush();
          transitionToIdle();
          break;

        case "turn_complete": {
          // --- Turn-complete deduplication ---
          const now = Date.now();
          const elapsed = now - lastTurnCompleteAt.current;

          if (
            elapsed < TURN_COMPLETE_DEDUP_MS &&
            !hadUserInputSinceLastTurn.current
          ) {
            console.log(
              `[useLiveSession] Ignoring duplicate turn_complete (${elapsed}ms since last, no user input)`
            );
            break;
          }

          lastTurnCompleteAt.current = now;
          hadUserInputSinceLastTurn.current = false;

          // --- Normal turn_complete handling ---
          if (audioRef.current?.hasPendingAudio) {
            turnCompleteRef.current = true;
          } else {
            turnCompleteRef.current = false;
            transitionToIdle();
          }
          break;
        }

        case "tool_call":
          handleToolCall(event.id, event.name, event.args);
          break;

        case "tool_call_cancelled":
          clientRef.current?.forceResetToolCallState();
          turnCompleteRef.current = false;
          transitionToIdle();
          break;

        case "go_away":
          handleGoAwayReconnect();
          break;

        case "error":
          if (event.error.message.includes("stale") && !isReconnectingRef.current) {
            console.warn("[useLiveSession] Stale connection detected, reconnecting...");
            attemptReconnect();
          } else {
            setError(event.error.message);
            setStatus("error");
          }
          break;

        case "session_resumption":
          break;
      }
    },
    [handleToolCall, attemptReconnect, handleGoAwayReconnect, setAiStateDeduped, transitionToIdle, gateMicCapture]
  );

  const handleEventRef = useRef(handleEvent);
  useEffect(() => {
    handleEventRef.current = handleEvent;
  }, [handleEvent]);

  // -----------------------------------------------
  // Visibility-aware health check
  // -----------------------------------------------

  const installVisibilityReconnect = useCallback(() => {
    if (visibilityHandlerRef.current) {
      document.removeEventListener("visibilitychange", visibilityHandlerRef.current);
    }

    const handler = () => {
      if (document.visibilityState !== "visible") return;
      if (statusRef.current !== "connected" && statusRef.current !== "reconnecting") return;

      const client = clientRef.current;
      if (!client) return;

      setTimeout(() => {
        if (!client.isHealthy && !isReconnectingRef.current && statusRef.current === "connected") {
          console.warn("[useLiveSession] Tab visible — connection unhealthy, reconnecting...");
          attemptReconnect();
        }
      }, 1000);
    };

    visibilityHandlerRef.current = handler;
    document.addEventListener("visibilitychange", handler);
  }, [attemptReconnect]);

  // -----------------------------------------------
  // Shared connection logic
  // -----------------------------------------------

  const connectToGemini = useCallback(
    async (sessionData: {
      model: string;
      apiKey: string;
      systemInstruction: string;
      tools: unknown[];
      voice: string;
    }) => {
      sessionDataRef.current = sessionData;
      reconnectAttemptRef.current = 0;
      isReconnectingRef.current = false;
      goAwayReconnectRef.current = false;
      turnCompleteRef.current = false;
      pendingContextQueue.current = [];
      lastTurnCompleteAt.current = 0;
      hadUserInputSinceLastTurn.current = false;

      const audio = new AudioEngine();
      await audio.init();

      audio.onPlaybackIdle = () => {
        if (turnCompleteRef.current) {
          turnCompleteRef.current = false;
          transitionToIdle();
        }
      };

      audioRef.current = audio;

      const client = new GeminiLiveClient({
        model: sessionData.model,
        apiKey: sessionData.apiKey,
        systemInstruction: sessionData.systemInstruction,
        tools: sessionData.tools as Tool[],
        voice: sessionData.voice,
        temperature: 0.7,
      });

      client.on(handleEvent);
      clientRef.current = client;

      setStatus("connecting");
      await client.connect();

      installVisibilityReconnect();

      client.sendText(
        "[SYSTEM: Session started. Greet the student briefly and let them know you're ready to help.]"
      );
      await waitForTurnComplete(client, 15000);

      await audio.startMic((base64) => {
        // Mark that user sent audio input (for turn_complete dedup)
        hadUserInputSinceLastTurn.current = true;
        client.sendAudio(base64);
      });

      if (audio.context && audio.micSourceNode) {
        const vol = new VolumeMonitor();
        vol.start(audio.context, audio.micSourceNode, setMicLevelThrottled);
        volumeRef.current = vol;
      }
    },
    [handleEvent, installVisibilityReconnect, transitionToIdle, setMicLevelThrottled]
  );

  // --- Start session ---
  const startSession = useCallback(
    async (config: SessionConfig) => {
      try {
        setStatus("starting");
        setError(null);

        const sessionId = crypto.randomUUID();
        sessionIdRef.current = sessionId;
        namespaceRef.current = config.sourceNamespace;

        const res = await fetch("/api/session/start", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sessionId,
            documentIds: config.documentIds || [],
            sourceNamespace: config.sourceNamespace,
            voice: config.voice,
          }),
        });

        if (!res.ok) {
          const err = await res.json();
          throw new Error(err.error || "Failed to start session");
        }

        const sessionData = await res.json();
        await connectToGemini(sessionData);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to start";
        setError(msg);
        setStatus("error");
      }
    },
    [connectToGemini]
  );

  // --- Connect with pre-fetched data ---
  const connectWithData = useCallback(
    async (data: SessionData) => {
      try {
        setStatus("connecting");
        setError(null);

        sessionIdRef.current = data.sessionId;
        namespaceRef.current = data.sourceNamespace;

        await connectToGemini(data);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to connect";
        setError(msg);
        setStatus("error");
      }
    },
    [connectToGemini]
  );

  // --- End session ---
  const endSession = useCallback(() => {
    setStatus("ended");
    isReconnectingRef.current = false;
    goAwayReconnectRef.current = false;
    turnCompleteRef.current = false;
    pendingContextQueue.current = [];
    lastTurnCompleteAt.current = 0;
    hadUserInputSinceLastTurn.current = false;
    volumeRef.current?.stop();
    audioRef.current?.destroy();
    clientRef.current?.disconnect();
    volumeRef.current = null;
    audioRef.current = null;
    clientRef.current = null;
    sessionDataRef.current = null;
    setAiStateDeduped("idle");
    setMicLevel(0);
    lastMicLevelRef.current = 0;
    hideUploadButtonRef.current();

    if (visibilityHandlerRef.current) {
      document.removeEventListener("visibilitychange", visibilityHandlerRef.current);
      visibilityHandlerRef.current = null;
    }

    const ns = namespaceRef.current;
    if (ns) {
      fetch("/api/session/cleanup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ namespace: ns }),
      }).catch((err) =>
        console.warn("[useLiveSession] Cleanup failed:", err)
      );
    }
  }, [setAiStateDeduped]);

  const sendText = useCallback((text: string) => {
    hadUserInputSinceLastTurn.current = true;
    clientRef.current?.sendText(text);
  }, []);

  // --- Whiteboard actions ---
  const removeWhiteboardItem = useCallback((itemId: string) => {
    setWhiteboard((prev) => prev.filter((item) => item.id !== itemId));
  }, []);

  const clearWhiteboard = useCallback(() => {
    setWhiteboard([]);
  }, []);

  const clearWhiteboardHideRequest = useCallback(() => {
    setWhiteboardHideRequested(false);
  }, []);

  const clearWhiteboardShowRequest = useCallback(() => {
    setWhiteboardShowRequested(false);
  }, []);

  const notifyWhiteboardState = useCallback((open: boolean) => {
    whiteboardOpenRef.current = open;
    if (statusRef.current === "connected") {
      queueContextMessage(
        open
          ? "[WHITEBOARD_STATE: OPENED] The student manually opened the whiteboard panel."
          : "[WHITEBOARD_STATE: CLOSED] The student manually closed the whiteboard panel."
      );
    }
  }, [queueContextMessage]);

  const updateWhiteboardInput = useCallback(
    (itemId: string, inputId: string, value: string) => {
      setWhiteboard((prev) =>
        prev.map((item) =>
          item.id === itemId
            ? {
                ...item,
                inputs: { ...(item.inputs || {}), [inputId]: value },
              }
            : item
        )
      );
    },
    []
  );

  const editWhiteboardContent = useCallback(
    (itemId: string, newContent: string) => {
      const items = whiteboardRef.current;
      const target = items.find((item) => item.id === itemId);
      if (!target || target.content === newContent) return;

      const oldContent = target.content;
      const diff = computeSimpleDiff(oldContent, newContent);

      const edit = {
        oldText: oldContent,
        newText: newContent,
        timestamp: Date.now(),
      };

      setWhiteboard((prev) =>
        prev.map((item) =>
          item.id === itemId
            ? {
                ...item,
                content: newContent,
                userEdits: [...(item.userEdits || []), edit],
              }
            : item
        )
      );

      if (statusRef.current === "connected") {
        const truncatedOld = diff.removed.slice(0, 200);
        const truncatedNew = diff.added.slice(0, 200);

        queueContextMessage(
          `[WHITEBOARD_EDIT: ${itemId}] The student edited a whiteboard section.\n` +
            `Changed: "${truncatedOld}${diff.removed.length > 200 ? "..." : ""}"\n` +
            `To: "${truncatedNew}${diff.added.length > 200 ? "..." : ""}"`
        );
      }
    },
    [queueContextMessage]
  );

  // --- UI dismissals ---
  const dismissUploadUI = useCallback(() => hideUploadButtonRef.current(), []);
  const dismissCameraUI = useCallback(() => setShowCameraUI(false), []);

  const onImageCaptured = useCallback(
    (base64: string, mimeType: string) => {
      setShowCameraUI(false);
      hadUserInputSinceLastTurn.current = true;
      clientRef.current?.sendImage(
        base64,
        mimeType,
        "Here is the image I want to share with you. Please look at it and help me."
      );
    },
    []
  );

  // --- Mid-session document upload ---
  const uploadDocument = useCallback(async (file: File) => {
    hideUploadButtonRef.current();

    setDocumentUploadStatus("uploading");
    setDocumentUploadError(null);

    queueContextMessage(
      `[UPLOAD_EVENT: STARTED] filename: "${file.name}"`
    );

    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("sessionId", sessionIdRef.current);
      formData.append("namespace", namespaceRef.current);

      const conversionTimer = setTimeout(() => {
        setDocumentUploadStatus("converting");
      }, 1500);

      const indexingTimer = setTimeout(() => {
        setDocumentUploadStatus("indexing");
      }, 10000);

      const res = await fetch("/api/documents/upload", {
        method: "POST",
        body: formData,
      });

      clearTimeout(conversionTimer);
      clearTimeout(indexingTimer);

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Upload failed");
      }

      const result = await res.json();

      setDocumentUploadStatus("done");

      queueContextMessage(
        `[UPLOAD_EVENT: COMPLETE] filename: "${result.title || result.fileName}", chunks: ${result.chunkCount}`
      );

      setTimeout(() => setDocumentUploadStatus(null), 3000);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Upload failed";
      setDocumentUploadStatus("error");
      setDocumentUploadError(msg);

      queueContextMessage(
        `[UPLOAD_EVENT: FAILED] filename: "${file.name}", error: "${msg}"`
      );
    }
  }, [queueContextMessage]);

  const clearUploadStatus = useCallback(() => {
    setDocumentUploadStatus(null);
    setDocumentUploadError(null);
  }, []);

  return {
    status,
    aiState,
    micLevel,
    transcript,
    whiteboard,
    showUploadUI,
    uploadUIMessage,
    showCameraUI,
    cameraUIMessage,
    error,
    documentUploadStatus,
    documentUploadError,
    whiteboardHideRequested,
    whiteboardShowRequested,
    startSession,
    connectWithData,
    endSession,
    sendText,
    removeWhiteboardItem,
    clearWhiteboard,
    clearWhiteboardHideRequest,
    clearWhiteboardShowRequest,
    notifyWhiteboardState,
    dismissUploadUI,
    dismissCameraUI,
    onImageCaptured,
    uploadDocument,
    clearUploadStatus,
    updateWhiteboardInput,
    editWhiteboardContent,
  };
}

// --- Helpers ---

function waitForTurnComplete(
  client: GeminiLiveClient,
  timeoutMs = 15000
): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        unsub();
        resolve();
      }
    }, timeoutMs);

    const unsub = client.on((event) => {
      if (event.type === "turn_complete" && !settled) {
        settled = true;
        clearTimeout(timer);
        unsub();
        resolve();
      }
    });
  });
}

function computeSimpleDiff(
  oldText: string,
  newText: string
): { removed: string; added: string } {
  let prefixLen = 0;
  const minLen = Math.min(oldText.length, newText.length);
  while (prefixLen < minLen && oldText[prefixLen] === newText[prefixLen]) {
    prefixLen++;
  }

  let suffixLen = 0;
  while (
    suffixLen < minLen - prefixLen &&
    oldText[oldText.length - 1 - suffixLen] ===
      newText[newText.length - 1 - suffixLen]
  ) {
    suffixLen++;
  }

  const removed = oldText.slice(prefixLen, oldText.length - suffixLen);
  const added = newText.slice(prefixLen, newText.length - suffixLen);

  return { removed, added };
}