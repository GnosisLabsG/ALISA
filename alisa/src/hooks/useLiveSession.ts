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
//   - Turn-complete dedup: ignores rapid duplicate turn_complete events
//   - Post-tool-call cooldown: delays context flush after tool calls
//     to prevent Gemini from generating duplicate spoken responses
//   - Context message debouncing: batches rapid context updates into
//     a single message to reduce noise in the conversation history
//   - Budget-aware tool responses: search results and whiteboard
//     serialization are truncated to prevent FUNCTION_PAYLOAD_TOO_LARGE
//   - Structured session logging via SessionLogger
//   - Mic-first teardown: mic is stopped BEFORE old client disconnect
//     during reconnection to prevent audio frame leaks (send:failed flood)
//   - Silent resumption: no context update sent after session resumption
//     with a handle — prevents 1007 INVALID_ARGUMENT crashes
//   - Robust reconnect state: isReconnectingRef always resets on failure
//     and re-triggers the next retry attempt
//   - Live camera: streams JPEG frames at 1 FPS via CameraEngine,
//     paused during reconnection and torn down on session end
//   - Unified attachments: single entry point for documents + images,
//     auto-routed by file type
//   - Interactive canvas: CanvasBridge places AI content on Excalidraw canvas,
//     CanvasSnapshotEngine captures user drawings and sends to Gemini
//   - Capabilities showcase: show_capabilities tool triggers visual ring
//   - Ghost turn loop prevention: tracks whether model produced audio in each
//     turn. Empty turn_complete events (no audio) skip context flush to break
//     the feedback loop: empty turn → flush → empty turn → flush...
//   - Reconnect cooldown: prevents rapid stale→reconnect→stale cycles after
//     silent resumption by enforcing a minimum gap between reconnect attempts
//
// Performance features:
//   - Deduped aiState: only triggers React re-render on actual change
//   - Throttled micLevel: quantized to 0.05 steps (~8 re-renders/sec vs 60)

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { GeminiLiveClient } from "@/lib/gemini";
import type { GeminiLiveEvent, Tool } from "@/lib/gemini";
import { AudioEngine, VolumeMonitor } from "@/lib/audio";
import { CameraEngine } from "@/lib/camera";
import { CanvasBridge, CanvasSnapshotEngine } from "@/lib/canvas";
import type { CanvasHandle } from "@/components/session/whiteboard/canvas";
import { SessionLogger } from "@/lib/session/logger";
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
  MAX_TOOL_RESPONSE_CHARS,
  MAX_WHITEBOARD_SERIALIZED_CHARS,
  MAX_WHITEBOARD_ITEM_SERIALIZED_CHARS,
  ECHO_SUPPRESSION_THRESHOLD,
  ATTACHMENT_DOCUMENT_TYPES,
  ATTACHMENT_IMAGE_TYPES,
  MAX_IMAGE_SIZE_MB,
  MAX_CONSECUTIVE_EMPTY_TURNS,
  RECONNECT_COOLDOWN_MS,
} from "@/lib/constants";
import { NON_BLOCKING_TOOLS, WHEN_IDLE_TOOLS } from "@/lib/session/tools";

// Minimum interval between turn_complete events to be considered distinct.
const TURN_COMPLETE_DEDUP_MS = 600;

// Extended dedup window after tool calls — Gemini's duplicate responses
// after tool calls can be spaced further apart than normal turn_completes.
const TURN_COMPLETE_DEDUP_POST_TOOL_MS = 1200;

// Delay before flushing context queue after all tool calls resolve.
// Lets Gemini finish its post-tool-call response before receiving new context,
// which is the primary trigger for "speaks twice" behavior.
const POST_TOOL_CONTEXT_FLUSH_DELAY_MS = 800;

// Debounce window for batching rapid context messages into one update.
const CONTEXT_DEBOUNCE_MS = 300;

// Maximum characters for whiteboard serialization in context updates.
const MAX_CONTEXT_UPDATE_LENGTH = 4000;

// -----------------------------------------------
// Whiteboard serializer (budget-aware)
// -----------------------------------------------

function serializeWhiteboard(items: WhiteboardItem[]): string {
  if (items.length === 0) return "The whiteboard is empty.";

  const parts: string[] = [];
  let totalLen = 0;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const label = `Section ${i + 1}`;
    const id = `[id: ${item.id}]`;
    const title = item.title ? ` — "${item.title}"` : "";

    let body: string;
    if (item.contentType === "image") {
      body = `[Image: ${item.content}]`;
    } else {
      body =
        item.content.length > MAX_WHITEBOARD_ITEM_SERIALIZED_CHARS
          ? item.content.slice(0, MAX_WHITEBOARD_ITEM_SERIALIZED_CHARS) + "\n...[truncated]"
          : item.content;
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

    const section = `${label} ${id}${title}:\n${body}`;

    // Stop adding if we'd exceed the total budget
    if (totalLen + section.length > MAX_WHITEBOARD_SERIALIZED_CHARS && parts.length > 0) {
      parts.push(`...[${items.length - i} more section(s) truncated]`);
      break;
    }

    parts.push(section);
    totalLen += section.length;
  }

  return parts.join("\n\n---\n\n");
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
// File type detection helper
// -----------------------------------------------

function isImageFile(file: File): boolean {
  return file.type in ATTACHMENT_IMAGE_TYPES || file.type.startsWith("image/");
}

function isDocumentFile(file: File): boolean {
  if (file.type in ATTACHMENT_DOCUMENT_TYPES) return true;
  // Fallback: check extension
  const ext = file.name.split(".").pop()?.toLowerCase();
  return !!ext && ["pdf", "docx", "txt", "md"].includes(ext);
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
  const [showAttachmentUI, setShowAttachmentUI] = useState(false);
  const [attachmentUIMessage, setAttachmentUIMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [documentUploadStatus, setDocumentUploadStatus] =
    useState<DocumentUploadStatus>(null);
  const [documentUploadError, setDocumentUploadError] = useState<
    string | null
  >(null);
  const [whiteboardHideRequested, setWhiteboardHideRequested] = useState(false);
  const [whiteboardShowRequested, setWhiteboardShowRequested] = useState(false);

  // Camera state
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);

  // Capabilities showcase
  const [capabilitiesVisible, setCapabilitiesVisible] = useState(false);

  // --- Refs ---
  const clientRef = useRef<GeminiLiveClient | null>(null);
  const audioRef = useRef<AudioEngine | null>(null);
  const volumeRef = useRef<VolumeMonitor | null>(null);
  const cameraRef = useRef<CameraEngine | null>(null);
  const sessionIdRef = useRef<string>("");
  const namespaceRef = useRef<string>("");
  const statusRef = useRef<LiveSessionState["status"]>("idle");
  const whiteboardRef = useRef<WhiteboardItem[]>([]);
  const attachmentDismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const whiteboardOpenRef = useRef(false);

  // Logger
  const loggerRef = useRef<SessionLogger | null>(null);

  // Canvas bridge + snapshot engine
  const canvasBridgeRef = useRef<CanvasBridge>(new CanvasBridge());
  const snapshotEngineRef = useRef<CanvasSnapshotEngine>(new CanvasSnapshotEngine());

  // Context message queue + debounce
  const pendingContextQueue = useRef<string[]>([]);
  const contextDebounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Turn-complete deduplication
  const lastTurnCompleteAt = useRef(0);
  const hadUserInputSinceLastTurn = useRef(false);

  // Ghost turn loop detection: tracks whether the model produced any audio
  // in the current turn. A turn_complete with no audio is an "empty turn" —
  // likely caused by our sendContextUpdate triggering a vacuous model response.
  // We avoid flushing context again on empty turns to break the loop.
  const hadAudioInCurrentTurn = useRef(false);
  const consecutiveEmptyTurns = useRef(0);

  // Reconnect cooldown: prevents rapid stale→reconnect→stale cycles.
  // After a successful reconnect, we record the time. If a disconnect
  // happens within RECONNECT_COOLDOWN_MS, we don't auto-reconnect.
  const reconnectCompletedAt = useRef(0);

  // Post-tool-call tracking for duplicate response mitigation
  const lastToolCallResolvedAt = useRef(0);
  const postToolFlushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Ref-backed aiState: avoids redundant React re-renders.
  const aiStateRef = useRef<LiveSessionState["aiState"]>("idle");
  const setAiStateDeduped = useCallback((next: LiveSessionState["aiState"]) => {
    if (aiStateRef.current !== next) {
      loggerRef.current?.log("ai:state", { from: aiStateRef.current, to: next });

      // Echo suppression: activate when AI speaks, deactivate when idle.
      const audio = audioRef.current;
      if (audio) {
        if (next === "speaking") {
          audio.setEchoSuppression(true, ECHO_SUPPRESSION_THRESHOLD);
        } else if (next === "idle") {
          audio.setEchoSuppression(false);
        }
      }

      // Camera frame gating: stop sending video frames while AI is speaking
      // or thinking. Continuous video frames during AI speech confuse the
      // model's response generation, causing silent/truncated audio output.
      // The camera stream and preview stay alive — only frame *sending* stops.
      if (next === "speaking" || next === "thinking") {
        cameraGatedRef.current = true;
      } else if (next === "idle") {
        cameraGatedRef.current = false;
      }

      aiStateRef.current = next;
      setAiState(next);
    }
  }, []);

  // Camera frame gating
  const cameraGatedRef = useRef(false);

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

  // Throttled mic level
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
      cameraRef.current?.stop();
      snapshotEngineRef.current.stop();
      if (attachmentDismissTimerRef.current)
        clearTimeout(attachmentDismissTimerRef.current);
      if (contextDebounceTimer.current)
        clearTimeout(contextDebounceTimer.current);
      if (postToolFlushTimer.current)
        clearTimeout(postToolFlushTimer.current);
      if (visibilityHandlerRef.current) {
        document.removeEventListener("visibilitychange", visibilityHandlerRef.current);
        visibilityHandlerRef.current = null;
      }
    };
  }, []);

  // --- Attachment UI helpers ---

  const showAttachmentButtonRef = useRef((message: string) => {
    if (attachmentDismissTimerRef.current)
      clearTimeout(attachmentDismissTimerRef.current);
    setShowAttachmentUI(true);
    setAttachmentUIMessage(message);
  });

  const hideAttachmentButtonRef = useRef(() => {
    if (attachmentDismissTimerRef.current) {
      clearTimeout(attachmentDismissTimerRef.current);
      attachmentDismissTimerRef.current = null;
    }
    setShowAttachmentUI(false);
    setAttachmentUIMessage("");
  });

  // -----------------------------------------------
  // Context message queue helpers
  // -----------------------------------------------

  const flushContextQueue = useCallback(() => {
    const client = clientRef.current;
    if (!client || pendingContextQueue.current.length === 0) return;

    const messages = pendingContextQueue.current.splice(0);
    const batched = messages.join("\n\n");

    const safeText = batched.length > MAX_CONTEXT_UPDATE_LENGTH
      ? batched.slice(0, MAX_CONTEXT_UPDATE_LENGTH) + "\n...[truncated]"
      : batched;

    loggerRef.current?.log("context:flush", { count: messages.length, size: safeText.length });
    client.sendContextUpdate(safeText);
  }, []);

  const scheduleContextFlush = useCallback(() => {
    if (contextDebounceTimer.current) {
      clearTimeout(contextDebounceTimer.current);
    }

    contextDebounceTimer.current = setTimeout(() => {
      contextDebounceTimer.current = null;
      if (aiStateRef.current === "idle") {
        flushContextQueue();
      }
    }, CONTEXT_DEBOUNCE_MS);
  }, [flushContextQueue]);

  const queueContextMessage = useCallback((text: string) => {
    const client = clientRef.current;
    if (!client || statusRef.current !== "connected") return;

    const safeText = text.length > MAX_CONTEXT_UPDATE_LENGTH
      ? text.slice(0, MAX_CONTEXT_UPDATE_LENGTH) + "\n...[truncated]"
      : text;

    pendingContextQueue.current.push(safeText);

    if (aiStateRef.current === "idle") {
      scheduleContextFlush();
    } else {
      loggerRef.current?.log("context:queued", {
        pending: pendingContextQueue.current.length,
        preview: safeText.slice(0, 60),
      });
    }
  }, [scheduleContextFlush]);

  // -----------------------------------------------
  // Transition to idle (shared logic)
  // -----------------------------------------------

  const transitionToIdle = useCallback((skipFlush = false) => {
    setAiStateDeduped("idle");

    // When skipFlush is true, we go idle but don't send any context.
    // This breaks the ghost turn loop: empty turn_complete → flush → empty turn_complete.
    // The queued context messages stay in the queue and will be flushed
    // on the next REAL turn (one that contained audio).
    if (skipFlush) {
      loggerRef.current?.log("context:flush-skipped", {
        reason: "empty-turn",
        pending: pendingContextQueue.current.length,
      });
      return;
    }

    const timeSinceToolCall = Date.now() - lastToolCallResolvedAt.current;

    if (timeSinceToolCall < POST_TOOL_CONTEXT_FLUSH_DELAY_MS) {
      const remainingDelay = POST_TOOL_CONTEXT_FLUSH_DELAY_MS - timeSinceToolCall;
      loggerRef.current?.log("context:post-tool-cooldown", { delayMs: remainingDelay });

      if (postToolFlushTimer.current) clearTimeout(postToolFlushTimer.current);
      postToolFlushTimer.current = setTimeout(() => {
        postToolFlushTimer.current = null;
        flushContextQueue();
      }, remainingDelay);
    } else {
      flushContextQueue();
    }
  }, [setAiStateDeduped, flushContextQueue]);

  // -----------------------------------------------
  // Tool call handler
  // -----------------------------------------------

  const handleToolCall = useCallback(
    async (id: string, name: string, args: Record<string, unknown>) => {
      const client = clientRef.current;
      if (!client) return;

      const toolStart = Date.now();
      const isNonBlocking = NON_BLOCKING_TOOLS.has(name);

      if (!isNonBlocking) {
        client.markToolCallPending();
        setAiStateDeduped("thinking");
      }

      loggerRef.current?.log("tool:exec-start", { id, name, nonBlocking: isNonBlocking });

      try {
        await withTimeout(
          executeToolCall(client, id, name, args),
          TOOL_CALL_TIMEOUT_MS,
          name
        );

        loggerRef.current?.log("tool:exec-done", {
          id,
          name,
          durationMs: Date.now() - toolStart,
        });
      } catch (err) {
        loggerRef.current?.log("tool:exec-error", {
          id,
          name,
          error: err instanceof Error ? err.message : String(err),
          durationMs: Date.now() - toolStart,
        });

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
        if (!isNonBlocking) {
          client.clearToolCallPending();
          lastToolCallResolvedAt.current = Date.now();
        }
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
    const scheduling: "SILENT" | "WHEN_IDLE" | undefined =
      WHEN_IDLE_TOOLS.has(name) ? "WHEN_IDLE"
        : NON_BLOCKING_TOOLS.has(name) ? "SILENT"
          : undefined;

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
          const budget = MAX_TOOL_RESPONSE_CHARS - 200;
          const included: string[] = [];
          let used = 0;

          for (const c of data.chunks as { index: number; heading: string; content: string }[]) {
            const entry = `[Result ${c.index} — ${c.heading}]\n${c.content}`;
            if (used + entry.length > budget && included.length > 0) break;
            included.push(entry);
            used += entry.length;
          }

          client.sendToolResponse(id, name, {
            results: included.join("\n\n---\n\n"),
            count: included.length,
            totalAvailable: data.chunks.length,
            note:
              "Use these results to answer the student. If results contain " +
              "image URLs, embed them in your whiteboard markdown with ![alt](url). " +
              "If results contain LaTeX, include it naturally with $ or $ delimiters.",
          }, scheduling);
        } else {
          client.sendToolResponse(id, name, {
            results: "",
            count: 0,
            note: "No relevant information found in the knowledge base.",
          }, scheduling);
        }
        break;
      }

      case "add_to_whiteboard": {
        // Dismiss capabilities ring — whiteboard will take over the center area
        setCapabilitiesVisible(false);

        const newItem: WhiteboardItem = {
          id: `wb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          contentType: "markdown",
          content: args.content as string,
          title: args.title as string | undefined,
          addedAt: Date.now(),
        };

        setWhiteboard((prev) => [...prev, newItem]);
        whiteboardOpenRef.current = true;

        const canvasBlock = canvasBridgeRef.current.addContentBlock(
          newItem.id,
          args.content as string,
          args.title as string | undefined
        );
        if (canvasBlock) {
          loggerRef.current?.log("canvas:block-added", {
            itemId: newItem.id,
            y: canvasBlock.y,
            height: canvasBlock.height,
          });
        }

        const currentCount = whiteboardRef.current.length + 1;
        client.sendToolResponse(id, name, {
          displayed: true,
          itemId: newItem.id,
          totalItems: currentCount,
        }, scheduling);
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
          }, scheduling);
          break;
        }

        if (!target.content.includes(oldText)) {
          client.sendToolResponse(id, name, {
            success: false,
            error: `Text not found in item "${itemId}". The oldText must match exactly (case-sensitive). Use get_whiteboard_contents to see the exact content.`,
          }, scheduling);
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
        }, scheduling);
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
          }, scheduling);
          break;
        }

        setWhiteboard((prev) => prev.filter((item) => item.id !== itemId));
        canvasBridgeRef.current.removeBlock(itemId);

        const remaining = whiteboardRef.current.length - 1;
        client.sendToolResponse(id, name, {
          success: true,
          removedItemId: itemId,
          remainingItems: remaining,
        }, scheduling);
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
          }, scheduling);
          break;
        }

        if (!target.content.includes(targetText)) {
          client.sendToolResponse(id, name, {
            success: false,
            error: `Text not found in item "${itemId}". The targetText must match exactly.`,
          }, scheduling);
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

        canvasBridgeRef.current.addHighlight(itemId, style);

        client.sendToolResponse(id, name, {
          success: true,
          itemId,
          style,
          note: `Applied "${style}" styling to the target text.`,
        }, scheduling);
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
          }, scheduling);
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
        }, scheduling);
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
          }, scheduling);
          break;
        }

        if (target.locked) {
          client.sendToolResponse(id, name, {
            success: true,
            itemId,
            note: "Inputs were already locked.",
            inputs: target.inputs || {},
          }, scheduling);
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
        }, scheduling);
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
          }, scheduling);
          break;
        }

        if (!target.locked) {
          client.sendToolResponse(id, name, {
            success: true,
            itemId,
            note: "Inputs were already unlocked.",
          }, scheduling);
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
        }, scheduling);
        break;
      }

      case "get_whiteboard_contents": {
        const serialized = serializeWhiteboard(whiteboardRef.current);
        client.sendToolResponse(id, name, {
          totalItems: whiteboardRef.current.length,
          panelOpen: whiteboardOpenRef.current,
          contents: serialized,
        }, scheduling);
        break;
      }

      case "clear_whiteboard": {
        const count = whiteboardRef.current.length;
        setWhiteboard([]);
        canvasBridgeRef.current.clearAllBlocks();

        client.sendToolResponse(id, name, {
          cleared: true,
          itemsRemoved: count,
        }, scheduling);
        break;
      }

      case "hide_whiteboard": {
        whiteboardOpenRef.current = false;
        setWhiteboardHideRequested(true);
        client.sendToolResponse(id, name, {
          hidden: true,
          note: "Whiteboard panel closed. Items are preserved and will reappear when reopened.",
        }, scheduling);
        break;
      }

      case "open_whiteboard": {
        // Dismiss capabilities ring — whiteboard will take over the center area
        setCapabilitiesVisible(false);
        whiteboardOpenRef.current = true;
        setWhiteboardShowRequested(true);
        client.sendToolResponse(id, name, {
          opened: true,
          itemCount: whiteboardRef.current.length,
          note:
            whiteboardRef.current.length > 0
              ? `Whiteboard panel opened with ${whiteboardRef.current.length} existing item(s).`
              : "Whiteboard panel opened. It is currently empty.",
        }, scheduling);
        break;
      }

      // -----------------------------------------------
      // Capabilities showcase
      // -----------------------------------------------
      case "show_capabilities": {
        setCapabilitiesVisible(true);
        client.sendToolResponse(id, name, { displayed: true }, scheduling);
        break;
      }

      // -----------------------------------------------
      // Unified attachment UI
      // -----------------------------------------------
      case "show_attachment_ui": {
        // Dismiss capabilities ring — attachment button appears near the orb
        setCapabilitiesVisible(false);
        showAttachmentButtonRef.current(
          (args.message as string) || "Share a file or image"
        );
        client.sendToolResponse(id, name, { displayed: true }, scheduling);
        break;
      }

      case "hide_attachment_ui": {
        hideAttachmentButtonRef.current();
        client.sendToolResponse(id, name, { dismissed: true }, scheduling);
        break;
      }

      // -----------------------------------------------
      // Legacy tool name support (graceful migration)
      // -----------------------------------------------
      case "show_upload_ui": {
        // Dismiss capabilities ring (legacy tool name)
        setCapabilitiesVisible(false);
        showAttachmentButtonRef.current(
          (args.message as string) || "Share a file or image"
        );
        client.sendToolResponse(id, name, { displayed: true }, scheduling);
        break;
      }

      case "hide_upload_ui": {
        hideAttachmentButtonRef.current();
        client.sendToolResponse(id, name, { dismissed: true }, scheduling);
        break;
      }

      case "show_camera_ui": {
        // Dismiss capabilities ring (legacy tool name)
        setCapabilitiesVisible(false);
        showAttachmentButtonRef.current(
          (args.message as string) || "Share a photo or image"
        );
        client.sendToolResponse(id, name, { displayed: true }, scheduling);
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
  // Shared mic teardown + reattach helper
  // -----------------------------------------------

  const teardownMicAndAudio = useCallback(() => {
    loggerRef.current?.log("audio:teardown-for-reconnect");
    if (audioRef.current) {
      audioRef.current.stopMic();
      audioRef.current.flush();
    }
    volumeRef.current?.stop();
    volumeRef.current = null;
    turnCompleteRef.current = false;
    snapshotEngineRef.current.pause();
  }, []);

  const reattachMic = useCallback(async (newClient: GeminiLiveClient) => {
    const audio = audioRef.current;
    if (!audio) return;

    await audio.startMic((base64) => {
      hadUserInputSinceLastTurn.current = true;
      newClient.sendAudio(base64);
    });

    loggerRef.current?.log("audio:mic-reattached");

    if (audio.context && audio.micSourceNode) {
      const vol = new VolumeMonitor();
      vol.start(audio.context, audio.micSourceNode, setMicLevelThrottled);
      volumeRef.current = vol;
    }

    snapshotEngineRef.current.resume();
  }, [setMicLevelThrottled]);

  // -----------------------------------------------
  // Camera teardown + reattach helpers
  // -----------------------------------------------

  const teardownCamera = useCallback(() => {
    const cam = cameraRef.current;
    if (cam && cam.active) {
      loggerRef.current?.log("camera:teardown-for-reconnect");
      cam.pause();
    }
  }, []);

  const reattachCamera = useCallback((newClient: GeminiLiveClient) => {
    const cam = cameraRef.current;
    if (!cam || !cam.active) return;
    cam.resume();
    loggerRef.current?.log("camera:reattached");
  }, []);

  // -----------------------------------------------
  // GoAway reconnect
  // -----------------------------------------------

  const handleGoAwayReconnect = useCallback(async () => {
    const data = sessionDataRef.current;
    const client = clientRef.current;
    if (!data || !client || goAwayReconnectRef.current) return;

    if (client.toolCallPending) {
      loggerRef.current?.log("reconnect:go-away-deferred", { reason: "tool-call-pending" });
      setTimeout(() => handleGoAwayReconnect(), 2000);
      return;
    }

    goAwayReconnectRef.current = true;
    const handle = client.resumptionHandle;

    loggerRef.current?.log("reconnect:go-away-start", {
      hasResumptionHandle: !!handle,
    });

    try {
      teardownMicAndAudio();
      teardownCamera();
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
      if (loggerRef.current) newClient.setLogger(loggerRef.current);
      clientRef.current = newClient;

      await newClient.connect(handle || undefined);
      await audioRef.current?.waitForIdle(5000);

      await reattachMic(newClient);
      reattachCamera(newClient);

      // Reset timestamps so the health checker doesn't immediately flag
      // this fresh connection as stale.
      reconnectCompletedAt.current = Date.now();
      newClient.resetLastMessageTime();

      loggerRef.current?.log("reconnect:go-away-success");
    } catch (err) {
      loggerRef.current?.log("reconnect:go-away-failed", {
        error: err instanceof Error ? err.message : String(err),
      });
      console.error("[useLiveSession] GoAway reconnect failed:", err);
    } finally {
      goAwayReconnectRef.current = false;
    }
  }, [teardownMicAndAudio, teardownCamera, reattachMic, reattachCamera]);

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
      loggerRef.current?.log("reconnect:exhausted", {
        attempts: MAX_RECONNECT_ATTEMPTS,
      });
      setStatus("error");
      setError(
        "Connection lost after multiple retries. Please click Try Again."
      );
      return;
    }

    isReconnectingRef.current = true;
    reconnectAttemptRef.current = attempt + 1;
    const delay = RECONNECT_BASE_DELAY_MS * Math.pow(2, attempt);

    loggerRef.current?.log("reconnect:attempt", {
      attempt: attempt + 1,
      maxAttempts: MAX_RECONNECT_ATTEMPTS,
      delayMs: delay,
      hasResumptionHandle: !!handle,
    });

    setStatus("reconnecting");
    setError(null);

    teardownMicAndAudio();
    teardownCamera();

    await new Promise((r) => setTimeout(r, delay));
    if (statusRef.current === "ended" || !isReconnectingRef.current) return;

    try {
      clientRef.current?.disconnect();

      const newClient = new GeminiLiveClient({
        model: data.model,
        apiKey: data.apiKey,
        systemInstruction: data.systemInstruction,
        tools: data.tools as Tool[],
        voice: data.voice,
        temperature: 0.7,
      });

      newClient.on(handleEventRef.current);
      if (loggerRef.current) newClient.setLogger(loggerRef.current);
      clientRef.current = newClient;

      await newClient.connect(handle || undefined);

      if (handle) {
        loggerRef.current?.log("reconnect:silent-resumption");
        await new Promise((r) => setTimeout(r, 500));
      } else {
        loggerRef.current?.log("reconnect:fresh-greet");
        newClient.sendText(
          "[SYSTEM: Session reconnected. Greet the student briefly and let them know you're ready to continue. Remind them they can ask what you can do at any time.]"
        );
        await waitForTurnComplete(newClient, 15000);
      }

      await reattachMic(newClient);
      reattachCamera(newClient);

      reconnectAttemptRef.current = 0;
      isReconnectingRef.current = false;

      // Reset timestamps so the health checker doesn't immediately flag
      // this fresh connection as stale after silent resumption.
      reconnectCompletedAt.current = Date.now();
      newClient.resetLastMessageTime();

      loggerRef.current?.log("reconnect:success", { attempt: attempt + 1, hadHandle: !!handle });
    } catch (err) {
      isReconnectingRef.current = false;

      loggerRef.current?.log("reconnect:failed", {
        attempt: attempt + 1,
        error: err instanceof Error ? err.message : String(err),
      });
      console.error(
        `[useLiveSession] Reconnect attempt ${attempt + 1} failed:`,
        err
      );

      if (reconnectAttemptRef.current < MAX_RECONNECT_ATTEMPTS) {
        loggerRef.current?.log("reconnect:scheduling-next", {
          nextAttempt: reconnectAttemptRef.current + 1,
        });
        attemptReconnect();
      } else {
        loggerRef.current?.log("reconnect:exhausted", {
          attempts: MAX_RECONNECT_ATTEMPTS,
        });
        setStatus("error");
        setError("Connection lost after multiple retries. Please click Try Again.");
      }
    }
  }, [teardownMicAndAudio, teardownCamera, reattachMic, reattachCamera]);

  // -----------------------------------------------
  // Event handler
  // -----------------------------------------------

  const handleEvent = useCallback(
    (event: GeminiLiveEvent) => {
      switch (event.type) {
        case "connected":
          setStatus("connected");
          setError(null);
          // Reset ghost turn tracking on fresh connection
          hadAudioInCurrentTurn.current = false;
          consecutiveEmptyTurns.current = 0;
          break;

        case "disconnected": {
          const code = event.code;
          const isRetryable =
            code !== undefined && RECONNECT_CODES.includes(code);
          const wasEnded = statusRef.current === "ended";
          const alreadyReconnecting = isReconnectingRef.current;
          const wasGoAway = goAwayReconnectRef.current;

          loggerRef.current?.log("event:disconnected", {
            code,
            reason: event.reason,
            isRetryable,
            wasEnded,
            alreadyReconnecting,
            wasGoAway,
          });

          if (wasEnded || wasGoAway) break;

          if (isRetryable && !alreadyReconnecting) {
            // Cooldown: don't auto-reconnect if we just finished one.
            // This prevents the stale→reconnect→stale rapid cycle that
            // happens when silent resumption succeeds but no messages flow.
            const sinceLastReconnect = Date.now() - reconnectCompletedAt.current;
            if (sinceLastReconnect < RECONNECT_COOLDOWN_MS && reconnectCompletedAt.current > 0) {
              loggerRef.current?.log("reconnect:cooldown-active", {
                sinceLastMs: sinceLastReconnect,
                cooldownMs: RECONNECT_COOLDOWN_MS,
              });
              setStatus("error");
              setError("Connection lost. Please try again.");
            } else {
              attemptReconnect();
            }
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
          // Track that this turn has real audio content.
          // Used by turn_complete to detect ghost/empty turns.
          hadAudioInCurrentTurn.current = true;
          setAiStateDeduped("speaking");
          turnCompleteRef.current = false;
          audioRef.current?.playAudio(event.data);
          break;

        case "text":
          setTranscript((prev) => [...prev, event.text]);
          break;

        case "interrupted":
          loggerRef.current?.log("event:interrupted");
          // Reset ghost turn tracking — an interrupt is a real user action
          hadAudioInCurrentTurn.current = false;
          consecutiveEmptyTurns.current = 0;
          turnCompleteRef.current = false;
          audioRef.current?.flush();
          // After an interrupt, skip context flush. The user just spoke over
          // the AI, so flushing context now would trigger an unwanted empty
          // response from the model. Context stays queued for next real turn.
          transitionToIdle(true);
          break;

        case "turn_complete": {
          const now = Date.now();
          const elapsed = now - lastTurnCompleteAt.current;

          const timeSinceToolCall = now - lastToolCallResolvedAt.current;
          const dedupWindow = timeSinceToolCall < 3000
            ? TURN_COMPLETE_DEDUP_POST_TOOL_MS
            : TURN_COMPLETE_DEDUP_MS;

          if (
            elapsed < dedupWindow &&
            !hadUserInputSinceLastTurn.current
          ) {
            loggerRef.current?.log("event:turn-complete-deduped", {
              elapsedMs: elapsed,
              dedupWindowMs: dedupWindow,
            });
            break;
          }

          lastTurnCompleteAt.current = now;
          hadUserInputSinceLastTurn.current = false;

          // ---- Ghost turn detection ----
          // Check if the model produced ANY audio during this turn.
          // An empty turn (no audio) means the model responded with silence,
          // likely triggered by our sendContextUpdate two-step approach.
          // We must NOT flush context again or we'll create an infinite loop:
          //   empty turn → flush → empty turn → flush → ...
          const wasEmptyTurn = !hadAudioInCurrentTurn.current;
          hadAudioInCurrentTurn.current = false; // Reset for next turn

          if (wasEmptyTurn) {
            consecutiveEmptyTurns.current++;
            loggerRef.current?.log("event:turn-complete-empty", {
              consecutive: consecutiveEmptyTurns.current,
              pendingContext: pendingContextQueue.current.length,
            });

            // Always skip context flush on empty turns to prevent the loop.
            // Context messages stay queued and will be flushed on the next
            // real turn (one that actually contained audio).
            const hasPendingAudio = audioRef.current?.hasPendingAudio;
            if (hasPendingAudio) {
              turnCompleteRef.current = true;
            } else {
              turnCompleteRef.current = false;
              transitionToIdle(true); // skipFlush = true
            }

            // After too many consecutive empty turns, purge the context queue.
            // These stale context messages (whiteboard state, camera state, etc.)
            // are what's causing the loop — they're outdated by now anyway.
            if (consecutiveEmptyTurns.current >= MAX_CONSECUTIVE_EMPTY_TURNS) {
              loggerRef.current?.log("event:empty-turn-loop-broken", {
                consecutive: consecutiveEmptyTurns.current,
                droppedContext: pendingContextQueue.current.length,
              });
              pendingContextQueue.current = [];
            }
            break;
          }

          // ---- Normal turn (had audio) ----
          consecutiveEmptyTurns.current = 0;

          const hasPending = audioRef.current?.hasPendingAudio;
          loggerRef.current?.log("event:turn-complete", {
            hasPendingAudio: hasPending,
            deferred: !!hasPending,
          });

          if (hasPending) {
            turnCompleteRef.current = true;
          } else {
            turnCompleteRef.current = false;
            transitionToIdle(); // Normal flush
          }
          break;
        }

        case "tool_call":
          handleToolCall(event.id, event.name, event.args);
          break;

        case "tool_call_cancelled":
          loggerRef.current?.log("event:tool-call-cancelled", { ids: event.ids });
          clientRef.current?.forceResetToolCallState();
          turnCompleteRef.current = false;
          transitionToIdle();
          break;

        case "generation_complete":
          // The model finished generating content for this turn.
          // Fires BEFORE turn_complete. Useful for diagnostics:
          // if generation_complete fires but no audio was received,
          // the model generated an empty response server-side.
          loggerRef.current?.log("event:generation-complete", {
            hadAudio: hadAudioInCurrentTurn.current,
          });
          break;

        case "go_away":
          handleGoAwayReconnect();
          break;

        case "error":
          if (event.error.message.includes("stale") && !isReconnectingRef.current) {
            // Cooldown check for stale-triggered reconnects too
            const sinceLastReconnect = Date.now() - reconnectCompletedAt.current;
            if (sinceLastReconnect < RECONNECT_COOLDOWN_MS && reconnectCompletedAt.current > 0) {
              loggerRef.current?.log("reconnect:stale-cooldown-active", {
                sinceLastMs: sinceLastReconnect,
              });
              setError(event.error.message);
              setStatus("error");
            } else {
              loggerRef.current?.log("event:stale-reconnect");
              attemptReconnect();
            }
          } else {
            loggerRef.current?.log("event:error", { message: event.error.message });
            setError(event.error.message);
            setStatus("error");
          }
          break;

        case "session_resumption":
          break;
      }
    },
    [handleToolCall, attemptReconnect, handleGoAwayReconnect, setAiStateDeduped, transitionToIdle]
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
          // Don't trigger reconnect if we just completed one
          const sinceLastReconnect = Date.now() - reconnectCompletedAt.current;
          if (sinceLastReconnect < RECONNECT_COOLDOWN_MS && reconnectCompletedAt.current > 0) {
            loggerRef.current?.log("health:tab-visible-cooldown", {
              sinceLastMs: sinceLastReconnect,
            });
            return;
          }
          loggerRef.current?.log("health:tab-visible-unhealthy");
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
      const logger = new SessionLogger(sessionIdRef.current);
      loggerRef.current = logger;
      logger.log("session:init", {
        model: sessionData.model,
        voice: sessionData.voice,
        toolCount: (sessionData.tools as unknown[]).length,
      });

      sessionDataRef.current = sessionData;
      reconnectAttemptRef.current = 0;
      isReconnectingRef.current = false;
      goAwayReconnectRef.current = false;
      turnCompleteRef.current = false;
      pendingContextQueue.current = [];
      lastTurnCompleteAt.current = 0;
      hadUserInputSinceLastTurn.current = false;
      lastToolCallResolvedAt.current = 0;
      hadAudioInCurrentTurn.current = false;
      consecutiveEmptyTurns.current = 0;

      const audio = new AudioEngine();
      await audio.init();
      logger.log("audio:init", { sampleRate: audio.context?.sampleRate });

      audio.onPlaybackIdle = () => {
        if (turnCompleteRef.current) {
          turnCompleteRef.current = false;
          logger.log("audio:playback-idle-deferred");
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

      client.setLogger(logger);
      client.on(handleEvent);
      clientRef.current = client;

      setStatus("connecting");
      await client.connect();

      installVisibilityReconnect();

      client.sendText(
        "[SYSTEM: Session started. Greet the student warmly and briefly. Let them know you're ready to help. Also mention that if they want to see what you're capable of, they can just ask — e.g. 'what can you do?' — and you'll show them your features visually.]"
      );
      await waitForTurnComplete(client, 15000);

      await audio.startMic((base64) => {
        hadUserInputSinceLastTurn.current = true;
        client.sendAudio(base64);
      });

      logger.log("audio:mic-started");

      if (audio.context && audio.micSourceNode) {
        const vol = new VolumeMonitor();
        vol.start(audio.context, audio.micSourceNode, setMicLevelThrottled);
        volumeRef.current = vol;
      }

      snapshotEngineRef.current.start(canvasBridgeRef.current, {
        sendImage: (base64, mimeType, text) => {
          hadUserInputSinceLastTurn.current = true;
          clientRef.current?.sendImage(base64, mimeType, text);
        },
        queueContext: (text) => {
          queueContextMessage(text);
        },
        isAiSpeaking: () => aiStateRef.current !== "idle",
      });
    },
    [handleEvent, installVisibilityReconnect, transitionToIdle, setMicLevelThrottled, queueContextMessage]
  );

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

  const endSession = useCallback(() => {
    loggerRef.current?.log("session:end", {
      durationMs: loggerRef.current?.elapsed,
      totalEvents: loggerRef.current?.size,
    });

    setStatus("ended");
    setWhiteboard([]);

    canvasBridgeRef.current.clearAll();
    canvasBridgeRef.current.reset();
    canvasBridgeRef.current.setHandle(null);
    snapshotEngineRef.current.stop();

    isReconnectingRef.current = false;
    goAwayReconnectRef.current = false;
    turnCompleteRef.current = false;
    hadAudioInCurrentTurn.current = false;
    consecutiveEmptyTurns.current = 0;
    reconnectCompletedAt.current = 0;
    pendingContextQueue.current = [];
    lastTurnCompleteAt.current = 0;
    hadUserInputSinceLastTurn.current = false;
    lastToolCallResolvedAt.current = 0;
    if (contextDebounceTimer.current) {
      clearTimeout(contextDebounceTimer.current);
      contextDebounceTimer.current = null;
    }
    if (postToolFlushTimer.current) {
      clearTimeout(postToolFlushTimer.current);
      postToolFlushTimer.current = null;
    }
    volumeRef.current?.stop();
    audioRef.current?.destroy();
    clientRef.current?.disconnect();

    cameraRef.current?.stop();
    cameraRef.current = null;
    cameraGatedRef.current = false;
    setCameraActive(false);
    setCameraStream(null);

    volumeRef.current = null;
    audioRef.current = null;
    clientRef.current = null;
    sessionDataRef.current = null;
    setAiStateDeduped("idle");
    setMicLevel(0);
    lastMicLevelRef.current = 0;
    hideAttachmentButtonRef.current();
    setCapabilitiesVisible(false);

    if (visibilityHandlerRef.current) {
      document.removeEventListener("visibilitychange", visibilityHandlerRef.current);
      visibilityHandlerRef.current = null;
    }

    const ns = namespaceRef.current;
    if (ns) {
      fetch("/api/session/cleanup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ namespace: ns, sessionId: sessionIdRef.current }),
      }).catch((err) =>
        console.warn("[useLiveSession] Cleanup failed:", err)
      );
    }
  }, [setAiStateDeduped]);

  const sendText = useCallback((text: string) => {
    hadUserInputSinceLastTurn.current = true;
    clientRef.current?.sendText(text);
  }, []);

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
          ? "[WHITEBOARD_STATE: OPENED] Internal context only — do NOT acknowledge or mention this to the student."
          : "[WHITEBOARD_STATE: CLOSED] Internal context only — do NOT acknowledge or mention this to the student."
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

  const dismissAttachmentUI = useCallback(() => hideAttachmentButtonRef.current(), []);

  const dismissCapabilities = useCallback(() => setCapabilitiesVisible(false), []);

  const setCanvasHandle = useCallback((handle: CanvasHandle | null) => {
    canvasBridgeRef.current.setHandle(handle);
    loggerRef.current?.log("canvas:handle-set", { connected: !!handle });
  }, []);

  const onCanvasDrawingActivity = useCallback((elementCount: number) => {
    snapshotEngineRef.current.onDrawingActivity(elementCount);
  }, []);

  // -----------------------------------------------
  // Unified attachment handler (documents + images)
  // -----------------------------------------------

  const handleAttachment = useCallback(async (file: File) => {
    hideAttachmentButtonRef.current();

    if (isImageFile(file)) {
      loggerRef.current?.log("attachment:image-start", {
        fileName: file.name,
        size: file.size,
        mimeType: file.type,
      });

      if (file.size > MAX_IMAGE_SIZE_MB * 1024 * 1024) {
        loggerRef.current?.log("attachment:image-too-large", {
          fileName: file.name,
          sizeMB: (file.size / 1024 / 1024).toFixed(1),
          maxMB: MAX_IMAGE_SIZE_MB,
        });
        setDocumentUploadStatus("error");
        setDocumentUploadError(`Image too large. Maximum size is ${MAX_IMAGE_SIZE_MB}MB.`);
        return;
      }

      try {
        setDocumentUploadStatus("uploading");
        setDocumentUploadError(null);

        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const result = reader.result as string;
            const b64 = result.split(",")[1];
            resolve(b64);
          };
          reader.onerror = () => reject(new Error("Failed to read image file"));
          reader.readAsDataURL(file);
        });

        hadUserInputSinceLastTurn.current = true;
        clientRef.current?.sendImage(
          base64,
          file.type || "image/jpeg",
          "Here is an image I want to share with you. Please look at it and help me."
        );

        loggerRef.current?.log("attachment:image-sent", {
          fileName: file.name,
          mimeType: file.type,
        });

        queueContextMessage(
          `[ATTACHMENT: IMAGE_SENT] The student shared an image: "${file.name}". You should be able to see it now — respond naturally about what you see.`
        );

        setDocumentUploadStatus("done");
        setTimeout(() => setDocumentUploadStatus(null), 2000);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to send image";
        loggerRef.current?.log("attachment:image-failed", {
          fileName: file.name,
          error: msg,
        });
        setDocumentUploadStatus("error");
        setDocumentUploadError(msg);
      }
    } else if (isDocumentFile(file)) {
      setDocumentUploadStatus("uploading");
      setDocumentUploadError(null);

      const uploadStart = Date.now();
      loggerRef.current?.log("attachment:document-start", {
        fileName: file.name,
        size: file.size,
      });

      queueContextMessage(
        `[ATTACHMENT: STARTED] filename: "${file.name}"`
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

        loggerRef.current?.log("attachment:document-complete", {
          fileName: result.title || result.fileName,
          chunks: result.chunkCount,
          durationMs: Date.now() - uploadStart,
        });

        queueContextMessage(
          `[ATTACHMENT: DOCUMENT_READY] filename: "${result.title || result.fileName}", chunks: ${result.chunkCount}`
        );

        setTimeout(() => setDocumentUploadStatus(null), 3000);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Upload failed";
        setDocumentUploadStatus("error");
        setDocumentUploadError(msg);

        loggerRef.current?.log("attachment:document-failed", {
          fileName: file.name,
          error: msg,
          durationMs: Date.now() - uploadStart,
        });

        queueContextMessage(
          `[ATTACHMENT: FAILED] filename: "${file.name}", error: "${msg}"`
        );
      }
    } else {
      loggerRef.current?.log("attachment:unsupported", {
        fileName: file.name,
        mimeType: file.type,
      });
      setDocumentUploadStatus("error");
      setDocumentUploadError(
        `Unsupported file type. Please share a document (PDF, DOCX, TXT, MD) or image (JPEG, PNG, WEBP, GIF).`
      );
    }
  }, [queueContextMessage]);

  const clearUploadStatus = useCallback(() => {
    setDocumentUploadStatus(null);
    setDocumentUploadError(null);
  }, []);

  // -----------------------------------------------
  // Live camera
  // -----------------------------------------------

  const startCamera = useCallback(
    async (facingMode?: "environment" | "user") => {
      const client = clientRef.current;
      if (!client || statusRef.current !== "connected") {
        console.warn("[useLiveSession] Cannot start camera — not connected");
        return;
      }

      if (cameraRef.current?.active) return;

      loggerRef.current?.log("camera:starting", { facingMode });

      try {
        const cam = new CameraEngine();
        cameraRef.current = cam;

        const stream = await cam.start((base64Jpeg) => {
          if (!cameraGatedRef.current) {
            clientRef.current?.sendVideoFrame(base64Jpeg);
          }
        }, facingMode);

        if (audioRef.current?.context?.state === "suspended") {
          loggerRef.current?.log("camera:resuming-audio-context");
          await audioRef.current.context.resume();
        }

        setCameraActive(true);
        setCameraStream(stream);

        loggerRef.current?.log("camera:started");

        queueContextMessage(
          "[CAMERA_STATE: ON] The student has turned on their live camera. " +
            "You can now see what they are showing you in real-time. " +
            "Acknowledge that you can see their camera feed and describe what you see if relevant."
        );
      } catch (err) {
        loggerRef.current?.log("camera:start-failed", {
          error: err instanceof Error ? err.message : String(err),
        });
        console.error("[useLiveSession] Camera start failed:", err);

        cameraRef.current?.stop();
        cameraRef.current = null;
        setCameraActive(false);
        setCameraStream(null);
      }
    },
    [queueContextMessage]
  );

  const stopCamera = useCallback(() => {
    const cam = cameraRef.current;
    if (!cam || !cam.active) return;

    loggerRef.current?.log("camera:stopping");

    cam.stop();
    cameraRef.current = null;
    cameraGatedRef.current = false;
    setCameraActive(false);
    setCameraStream(null);

    loggerRef.current?.log("camera:stopped");

    if (statusRef.current === "connected") {
      queueContextMessage(
        "[CAMERA_STATE: OFF] The student has turned off their live camera. " +
          "You can no longer see what they were showing you."
      );
    }
  }, [queueContextMessage]);

  const toggleCamera = useCallback(
    async (facingMode?: "environment" | "user") => {
      if (cameraRef.current?.active) {
        stopCamera();
      } else {
        await startCamera(facingMode);
      }
    },
    [startCamera, stopCamera]
  );

  return {
    status,
    aiState,
    micLevel,
    transcript,
    whiteboard,
    showAttachmentUI,
    attachmentUIMessage,
    error,
    documentUploadStatus,
    documentUploadError,
    whiteboardHideRequested,
    whiteboardShowRequested,
    logger: loggerRef.current,
    cameraActive,
    cameraStream,
    canvasBridge: canvasBridgeRef.current,
    capabilitiesVisible,
    startSession,
    connectWithData,
    endSession,
    sendText,
    removeWhiteboardItem,
    clearWhiteboard,
    clearWhiteboardHideRequest,
    clearWhiteboardShowRequest,
    notifyWhiteboardState,
    dismissAttachmentUI,
    handleAttachment,
    clearUploadStatus,
    updateWhiteboardInput,
    editWhiteboardContent,
    startCamera,
    stopCamera,
    toggleCamera,
    setCanvasHandle,
    onCanvasDrawingActivity,
    dismissCapabilities,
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