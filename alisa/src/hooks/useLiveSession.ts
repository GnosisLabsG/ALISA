// src/hooks/useLiveSession.ts
//
// Main hook that orchestrates the entire live session:
// - Gemini WebSocket connection (via GeminiLiveClient)
// - Audio capture + playback (via AudioEngine)
// - Volume monitoring (via VolumeMonitor)
// - Tool call handling (search_knowledge_base, show_whiteboard, etc.)
// - Mid-session document upload
// - Session state management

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
  WhiteboardContent,
  DocumentUploadStatus,
} from "./useLiveSession.types";

export function useLiveSession(): UseLiveSessionReturn {
  // --- State ---
  const [status, setStatus] = useState<LiveSessionState["status"]>("idle");
  const [aiState, setAiState] = useState<LiveSessionState["aiState"]>("idle");
  const [micLevel, setMicLevel] = useState(0);
  const [transcript, setTranscript] = useState<string[]>([]);
  const [whiteboard, setWhiteboard] = useState<WhiteboardContent | null>(null);
  const [showUploadUI, setShowUploadUI] = useState(false);
  const [uploadUIMessage, setUploadUIMessage] = useState("");
  const [showCameraUI, setShowCameraUI] = useState(false);
  const [cameraUIMessage, setCameraUIMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [documentUploadStatus, setDocumentUploadStatus] = useState<DocumentUploadStatus>(null);
  const [documentUploadError, setDocumentUploadError] = useState<string | null>(null);

  // --- Refs ---
  const clientRef = useRef<GeminiLiveClient | null>(null);
  const audioRef = useRef<AudioEngine | null>(null);
  const volumeRef = useRef<VolumeMonitor | null>(null);
  const sessionIdRef = useRef<string>("");
  const namespaceRef = useRef<string>("");
  const statusRef = useRef<LiveSessionState["status"]>("idle");

  // Keep statusRef in sync
  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  // --- Cleanup on unmount ---
  useEffect(() => {
    return () => {
      clientRef.current?.disconnect();
      audioRef.current?.destroy();
      volumeRef.current?.stop();
    };
  }, []);

  // --- Tool call handler ---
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
                note: "No relevant information found in the knowledge base. Let the student know and offer to help another way.",
              });
            }
          } catch {
            client.sendToolResponse(id, name, {
              error:
                "Failed to search knowledge base. Try answering from what you already know.",
            });
          }
          break;
        }

        case "show_whiteboard": {
          setWhiteboard({
            contentType: args.content_type as WhiteboardContent["contentType"],
            content: args.content as string,
            title: args.title as string | undefined,
          });
          client.sendToolResponse(id, name, { displayed: true });
          break;
        }

        case "show_upload_ui": {
          setShowUploadUI(true);
          setUploadUIMessage((args.message as string) || "Upload a document");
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

  // --- Gemini event handler ---
  const handleEvent = useCallback(
    (event: GeminiLiveEvent) => {
      switch (event.type) {
        case "connected":
          setStatus("connected");
          setError(null);
          break;

        case "disconnected":
          if (statusRef.current !== "ended") {
            setStatus("error");
            setError(event.reason || "Disconnected");
          }
          break;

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
    [handleToolCall]
  );

  // --- Shared connection logic ---
  const connectToGemini = useCallback(
    async (sessionData: {
      model: string;
      apiKey: string;
      systemInstruction: string;
      tools: unknown[];
      voice: string;
    }) => {
      // 1. Initialize audio engine
      const audio = new AudioEngine();
      await audio.init();
      audioRef.current = audio;

      // 2. Create Gemini client
      const client = new GeminiLiveClient({
        model: sessionData.model,
        apiKey: sessionData.apiKey,
        systemInstruction: sessionData.systemInstruction,
        tools: sessionData.tools as Tool[],
        voice: sessionData.voice,
        temperature: 0.7,
      });

      // 3. Subscribe to events
      client.on(handleEvent);
      clientRef.current = client;

      // 4. Connect WebSocket
      setStatus("connecting");
      await client.connect();

      // 5. Prime the model — give it a moment to fully register tools
      // Without this, tool calls on the very first turn can fail
      // with "Operation is not implemented" on cold starts
      client.sendText(
        "[SYSTEM: Session started. Greet the student briefly and let them know you're ready to help.]"
      );
      await new Promise((r) => setTimeout(r, 1000));

      // 6. Start mic capture
      await audio.startMic((base64) => {
        client.sendAudio(base64);
      });

      // 7. Start volume monitor
      if (audio.context && audio.micSourceNode) {
        const vol = new VolumeMonitor();
        vol.start(audio.context, audio.micSourceNode, setMicLevel);
        volumeRef.current = vol;
      }
    },
    [handleEvent]
  );

  // --- Start session (full flow — calls API first) ---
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
        console.error("[useLiveSession] Start error:", err);
      }
    },
    [connectToGemini]
  );

  // --- Connect with pre-fetched data (skips API call) ---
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
        console.error("[useLiveSession] Connect error:", err);
      }
    },
    [connectToGemini]
  );

  // --- End session ---
  const endSession = useCallback(() => {
    setStatus("ended");
    volumeRef.current?.stop();
    audioRef.current?.destroy();
    clientRef.current?.disconnect();
    volumeRef.current = null;
    audioRef.current = null;
    clientRef.current = null;
    setAiState("idle");
    setMicLevel(0);
  }, []);

  // --- Send text message ---
  const sendText = useCallback((text: string) => {
    clientRef.current?.sendText(text);
  }, []);

  // --- UI dismissals ---
  const dismissWhiteboard = useCallback(() => setWhiteboard(null), []);
  const dismissUploadUI = useCallback(() => setShowUploadUI(false), []);
  const dismissCameraUI = useCallback(() => setShowCameraUI(false), []);

  // --- Notify Gemini about uploaded document ---
  const onDocumentUploaded = useCallback((summary: string) => {
    setShowUploadUI(false);
    clientRef.current?.sendText(
      `[SYSTEM: New document has been processed and added to the knowledge base. ${summary}. ` +
        `You can now use search_knowledge_base to find information from this document.]`
    );
  }, []);

  // --- Send captured image to Gemini ---
  const onImageCaptured = useCallback((base64: string, mimeType: string) => {
    setShowCameraUI(false);
    clientRef.current?.sendImage(
      base64,
      mimeType,
      "Here is the image I want to share with you. Please look at it and help me."
    );
  }, []);

  // --- Mid-session document upload (full pipeline) ---
  const uploadDocument = useCallback(async (file: File) => {
    setDocumentUploadStatus("uploading");
    setDocumentUploadError(null);
    setShowUploadUI(false);

    // Tell Gemini the student is uploading so it can say filler
    clientRef.current?.sendText(
      `[SYSTEM: The student is uploading a document called "${file.name}". ` +
        `Say something brief like "Let me take a look at that" or "One moment while I read through this." ` +
        `Do NOT say you can't see files. The system is processing it.]`
    );

    try {
      // Build FormData
      const formData = new FormData();
      formData.append("file", file);
      formData.append("sessionId", sessionIdRef.current);
      formData.append("namespace", namespaceRef.current);

      // Optimistic status updates based on timing
      // Conversion typically takes longest, then indexing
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

      // Notify Gemini that the document is ready
      clientRef.current?.sendText(
        `[SYSTEM: Document "${result.title || result.fileName}" has been processed and indexed. ` +
          `${result.chunkCount} sections are now searchable. ` +
          `Use search_knowledge_base to find information from this document. ` +
          `Let the student know their document is ready.]`
      );

      // Auto-clear "done" status after a few seconds
      setTimeout(() => {
        setDocumentUploadStatus(null);
      }, 3000);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Upload failed";
      console.error("[useLiveSession] Upload error:", err);
      setDocumentUploadStatus("error");
      setDocumentUploadError(msg);

      // Tell Gemini the upload failed
      clientRef.current?.sendText(
        `[SYSTEM: Document upload failed: ${msg}. Let the student know and offer to try again.]`
      );
    }
  }, []);

  // --- Clear upload status ---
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
    dismissWhiteboard,
    dismissUploadUI,
    dismissCameraUI,
    onDocumentUploaded,
    onImageCaptured,
    uploadDocument,
    clearUploadStatus,
  };
}