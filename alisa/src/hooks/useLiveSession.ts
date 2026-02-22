// src/hooks/useLiveSession.ts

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
} from "@/lib/constants";

// Auto-dismiss upload UI after this many ms if no file is selected
const UPLOAD_UI_AUTO_DISMISS_MS = 30_000;

// --- Whiteboard serializer for get_whiteboard_contents ---

function serializeWhiteboard(items: WhiteboardItem[]): string {
  if (items.length === 0) return "The whiteboard is empty.";

  return items
    .map((item, i) => {
      const label = `Item ${i + 1} (${item.contentType})`;
      const title = item.title ? ` — "${item.title}"` : "";
      const body =
        item.contentType === "image"
          ? `[Image: ${item.content}]`
          : item.content;
      return `${label}${title}:\n${body}`;
    })
    .join("\n\n---\n\n");
}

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
  const [documentUploadError, setDocumentUploadError] = useState<string | null>(null);

  // --- Refs ---
  const clientRef = useRef<GeminiLiveClient | null>(null);
  const audioRef = useRef<AudioEngine | null>(null);
  const volumeRef = useRef<VolumeMonitor | null>(null);
  const sessionIdRef = useRef<string>("");
  const namespaceRef = useRef<string>("");
  const statusRef = useRef<LiveSessionState["status"]>("idle");
  const whiteboardRef = useRef<WhiteboardItem[]>([]);
  const uploadDismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Reconnection state
  const reconnectAttemptRef = useRef(0);
  const isReconnectingRef = useRef(false);
  const sessionDataRef = useRef<{
    model: string;
    apiKey: string;
    systemInstruction: string;
    tools: unknown[];
    voice: string;
  } | null>(null);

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
      clientRef.current?.disconnect();
      audioRef.current?.destroy();
      volumeRef.current?.stop();
      if (uploadDismissTimerRef.current) clearTimeout(uploadDismissTimerRef.current);
    };
  }, []);

  // --- Upload UI helpers via refs (safe to call from stale closures) ---

  const showUploadButtonRef = useRef((message: string) => {
    if (uploadDismissTimerRef.current) clearTimeout(uploadDismissTimerRef.current);
    setShowUploadUI(true);
    setUploadUIMessage(message);
    uploadDismissTimerRef.current = setTimeout(() => {
      setShowUploadUI(false);
      setUploadUIMessage("");
      uploadDismissTimerRef.current = null;
    }, UPLOAD_UI_AUTO_DISMISS_MS);
  });

  const hideUploadButtonRef = useRef(() => {
    if (uploadDismissTimerRef.current) {
      clearTimeout(uploadDismissTimerRef.current);
      uploadDismissTimerRef.current = null;
    }
    setShowUploadUI(false);
    setUploadUIMessage("");
  });

  // --- Tool call handler (no external callback deps — keeps chain stable) ---
  const handleToolCall = useCallback(
    async (id: string, name: string, args: Record<string, unknown>) => {
      const client = clientRef.current;
      if (!client) return;

      switch (name) {
        case "search_knowledge_base": {
          setAiState("thinking");
          try {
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
                  "<image-link> URLs, use show_whiteboard with content_type 'image' to display them. " +
                  "If results contain $LaTeX$, use show_whiteboard with content_type 'latex' to render equations.",
              });
            } else {
              client.sendToolResponse(id, name, {
                results: "",
                count: 0,
                note: "No relevant information found in the knowledge base.",
              });
            }
          } catch {
            client.sendToolResponse(id, name, {
              error: "Failed to search knowledge base.",
            });
          }
          break;
        }

        case "show_whiteboard": {
          const newItem: WhiteboardItem = {
            id: `wb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            contentType: args.content_type as WhiteboardItem["contentType"],
            content: args.content as string,
            title: args.title as string | undefined,
            addedAt: Date.now(),
          };

          setWhiteboard((prev) => [...prev, newItem]);

          const currentCount = whiteboardRef.current.length + 1;
          client.sendToolResponse(id, name, {
            displayed: true,
            itemId: newItem.id,
            totalItems: currentCount,
          });
          break;
        }

        case "get_whiteboard_contents": {
          const serialized = serializeWhiteboard(whiteboardRef.current);
          client.sendToolResponse(id, name, {
            totalItems: whiteboardRef.current.length,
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

        case "show_upload_ui": {
          showUploadButtonRef.current((args.message as string) || "Upload a document");
          client.sendToolResponse(id, name, { displayed: true });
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
    },
    []
  );

  // --- Auto-reconnect logic ---
  const attemptReconnect = useCallback(async () => {
    const data = sessionDataRef.current;
    const client = clientRef.current;
    if (!data || !client) return;

    const handle = client.resumptionHandle;
    const attempt = reconnectAttemptRef.current;

    if (attempt >= MAX_RECONNECT_ATTEMPTS) {
      isReconnectingRef.current = false;
      setStatus("error");
      setError("Connection lost after multiple retries. Please click Try Again.");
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
        newClient.sendText(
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

        await audioRef.current.startMic((base64) => {
          newClient.sendAudio(base64);
        });

        if (audioRef.current.context && audioRef.current.micSourceNode) {
          volumeRef.current?.stop();
          const vol = new VolumeMonitor();
          vol.start(audioRef.current.context, audioRef.current.micSourceNode, setMicLevel);
          volumeRef.current = vol;
        }
      }

      reconnectAttemptRef.current = 0;
      isReconnectingRef.current = false;
    } catch (err) {
      console.error(`[useLiveSession] Reconnect attempt ${attempt + 1} failed:`, err);
    }
  }, [handleToolCall]);

  // --- Gemini event handler ---
  const handleEvent = useCallback(
    (event: GeminiLiveEvent) => {
      switch (event.type) {
        case "connected":
          setStatus("connected");
          setError(null);
          break;

        case "disconnected": {
          const code = event.code;
          const isRetryable = code !== undefined && RECONNECT_CODES.includes(code);
          const wasEnded = statusRef.current === "ended";
          const alreadyReconnecting = isReconnectingRef.current;

          if (wasEnded) break;

          if (isRetryable && !alreadyReconnecting) {
            attemptReconnect();
          } else if (!alreadyReconnecting) {
            setStatus("error");
            setError(event.reason || "Disconnected");
          }
          break;
        }

        case "audio":
          setAiState("speaking");
          audioRef.current?.playAudio(event.data);
          break;

        case "text":
          setTranscript((prev) => [...prev, event.text]);
          break;

        case "interrupted":
          audioRef.current?.flush();
          setAiState("idle");
          break;

        case "turn_complete":
          setAiState("idle");
          break;

        case "tool_call":
          handleToolCall(event.id, event.name, event.args);
          break;

        case "tool_call_cancelled":
          setAiState("idle");
          break;

        case "error":
          setError(event.error.message);
          setStatus("error");
          break;

        case "session_resumption":
          break;
      }
    },
    [handleToolCall, attemptReconnect]
  );

  const handleEventRef = useRef(handleEvent);
  useEffect(() => {
    handleEventRef.current = handleEvent;
  }, [handleEvent]);

  // --- Shared connection logic ---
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

      const audio = new AudioEngine();
      await audio.init();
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

      client.sendText(
        "[SYSTEM: Session started. Greet the student briefly and let them know you're ready to help.]"
      );
      await waitForTurnComplete(client, 15000);

      await audio.startMic((base64) => {
        client.sendAudio(base64);
      });

      if (audio.context && audio.micSourceNode) {
        const vol = new VolumeMonitor();
        vol.start(audio.context, audio.micSourceNode, setMicLevel);
        volumeRef.current = vol;
      }
    },
    [handleEvent]
  );

  // --- Start session (full flow) ---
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
    volumeRef.current?.stop();
    audioRef.current?.destroy();
    clientRef.current?.disconnect();
    volumeRef.current = null;
    audioRef.current = null;
    clientRef.current = null;
    sessionDataRef.current = null;
    setAiState("idle");
    setMicLevel(0);
    hideUploadButtonRef.current();

    // Clean up Pinecone namespace (fire-and-forget)
    const ns = namespaceRef.current;
    if (ns) {
      fetch("/api/session/cleanup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ namespace: ns }),
      }).catch((err) => console.warn("[useLiveSession] Cleanup failed:", err));
    }
  }, []);

  const sendText = useCallback((text: string) => {
    clientRef.current?.sendText(text);
  }, []);

  // --- Whiteboard actions ---
  const removeWhiteboardItem = useCallback((itemId: string) => {
    setWhiteboard((prev) => prev.filter((item) => item.id !== itemId));
  }, []);

  const clearWhiteboard = useCallback(() => {
    setWhiteboard([]);
  }, []);

  // --- UI dismissals ---
  const dismissUploadUI = useCallback(() => hideUploadButtonRef.current(), []);
  const dismissCameraUI = useCallback(() => setShowCameraUI(false), []);

  const onImageCaptured = useCallback((base64: string, mimeType: string) => {
    setShowCameraUI(false);
    clientRef.current?.sendImage(
      base64,
      mimeType,
      "Here is the image I want to share with you. Please look at it and help me."
    );
  }, []);

  // --- Mid-session document upload ---
  const uploadDocument = useCallback(async (file: File) => {
    // Hide the upload button immediately
    hideUploadButtonRef.current();

    setDocumentUploadStatus("uploading");
    setDocumentUploadError(null);

    // Tell the AI the upload has started — be VERY explicit it's not ready yet
    clientRef.current?.sendText(
      `[SYSTEM: The student has started uploading a document called "${file.name}". ` +
        `The document is currently being processed — this takes a while. It is NOT ready yet. ` +
        `Do NOT say the document is ready, finished, or processed. Do NOT say you can read it yet. ` +
        `Say something brief like "Great, I see your document! It'll take a moment to process — ` +
        `we can keep chatting in the meantime." Then continue the conversation normally. ` +
        `You will receive a separate INTERRUPT message when processing is actually complete.]`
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

      // HIGH PRIORITY: Send completion message that will interrupt the AI
      clientRef.current?.sendText(
        `[SYSTEM — HIGH PRIORITY INTERRUPT: Document "${result.title || result.fileName}" ` +
          `has finished processing! ${result.chunkCount} sections are now searchable. ` +
          `IMMEDIATELY acknowledge this to the student — interrupt whatever you were saying. ` +
          `Say something natural and excited like "Oh, looks like I've finished reading through your document! ` +
          `I'm ready to answer anything from it now." Then use search_knowledge_base when they ask questions about it.]`
      );

      setTimeout(() => setDocumentUploadStatus(null), 3000);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Upload failed";
      setDocumentUploadStatus("error");
      setDocumentUploadError(msg);

      clientRef.current?.sendText(
        `[SYSTEM: Document upload failed with error: ${msg}. ` +
          `Let the student know gently and offer to try again. ` +
          `If they want to retry, call show_upload_ui to give them the button again.]`
      );
    }
  }, []);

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
    startSession,
    connectWithData,
    endSession,
    sendText,
    removeWhiteboardItem,
    clearWhiteboard,
    dismissUploadUI,
    dismissCameraUI,
    onImageCaptured,
    uploadDocument,
    clearUploadStatus,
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