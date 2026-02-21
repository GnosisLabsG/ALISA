"use client";

import { useState, useCallback, useRef, useEffect } from "react";
import { MicrophoneCapture, AudioPlayer } from "@/lib/audio";
import { useWebSocket } from "@/hooks/useWebSocket";
import type {
  ServerEvent,
  SessionStatus,
  AIState,
  WhiteboardElement,
  TranscriptEntry,
} from "@/lib/types";

export function useSession() {
  // Session state
  const [status, setStatus] = useState<SessionStatus>("idle");
  const [aiState, setAIState] = useState<AIState>("idle");
  const [error, setError] = useState<string | null>(null);

  // Whiteboard
  const [whiteboardVisible, setWhiteboardVisible] = useState(false);
  const [whiteboardTitle, setWhiteboardTitle] = useState("");
  const [whiteboardElements, setWhiteboardElements] = useState<WhiteboardElement[]>([]);

  // Upload prompt
  const [showUpload, setShowUpload] = useState(false);
  const [uploadType, setUploadType] = useState<"document" | "image" | "any">("any");
  const [uploadMessage, setUploadMessage] = useState("");

  // Transcript
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);

  // Refs
  const micRef = useRef<MicrophoneCapture | null>(null);
  const playerRef = useRef<AudioPlayer | null>(null);
  const pendingStartRef = useRef<{
    documentId?: string | null;
    namespace?: string | null;
  } | null>(null);

  // Initialize audio player on mount
  useEffect(() => {
    playerRef.current = new AudioPlayer();
    return () => {
      playerRef.current?.destroy();
      micRef.current?.stop();
    };
  }, []);

  // Handle server events
  const handleServerEvent = useCallback((event: ServerEvent) => {
    switch (event.type) {
      case "session_ready":
        setStatus("active");
        setAIState("idle");
        setError(null);
        break;

      case "session_error":
        setError(event.error);
        setStatus("error");
        break;

      case "ai_speaking":
        setAIState(event.started ? "speaking" : "idle");
        break;

      case "ai_thinking":
        setAIState("thinking");
        break;

      case "transcription":
        setTranscript((prev) => [
          ...prev,
          { text: event.text, source: event.source, timestamp: Date.now() },
        ]);
        break;

      case "whiteboard_update":
        setWhiteboardTitle(event.title || "");
        setWhiteboardElements(event.elements || []);
        setWhiteboardVisible(true);
        break;

      case "whiteboard_clear":
        setWhiteboardVisible(false);
        setWhiteboardElements([]);
        setWhiteboardTitle("");
        break;

      case "show_upload":
        setShowUpload(true);
        setUploadType(event.upload_type);
        setUploadMessage(event.message);
        break;

      case "upload_processing":
        if (event.status === "ready") {
          setShowUpload(false);
        }
        break;
    }
  }, []);

  // Handle incoming audio from Gemini
  const handleAudioData = useCallback((data: ArrayBuffer) => {
    playerRef.current?.play(data);
  }, []);

  // WebSocket connection
  const { isConnected, connect, disconnect, sendMessage, sendAudio } = useWebSocket({
    onServerEvent: handleServerEvent,
    onAudioData: handleAudioData,
  });

  // When WebSocket connects, send the pending session_start and start mic
  useEffect(() => {
    if (!isConnected || !pendingStartRef.current) return;

    const params = pendingStartRef.current;
    pendingStartRef.current = null;

    setStatus("connecting");
    sendMessage({
      type: "session_start",
      document_id: params.documentId,
      namespace: params.namespace,
    });

    // Start microphone
    const mic = new MicrophoneCapture();
    mic
      .start((audioData) => {
        sendAudio(audioData);
      })
      .then(() => {
        micRef.current = mic;
      })
      .catch((e) => {
        console.error("Microphone error:", e);
        setError("Failed to access microphone. Please check permissions.");
        setStatus("error");
      });
  }, [isConnected, sendMessage, sendAudio]);

  // Start a tutoring session
  const startSession = useCallback(
    (documentId?: string | null, namespace?: string | null) => {
      setError(null);
      setStatus("preparing");
      setTranscript([]);
      setWhiteboardVisible(false);
      setWhiteboardElements([]);
      setShowUpload(false);

      // Store params — the useEffect above fires when WS connects
      pendingStartRef.current = { documentId, namespace };
      connect();
    },
    [connect]
  );

  // End the session
  const endSession = useCallback(() => {
    micRef.current?.stop();
    micRef.current = null;

    playerRef.current?.interrupt();

    sendMessage({ type: "session_end" });
    disconnect();

    setStatus("idle");
    setAIState("idle");
    setWhiteboardVisible(false);
    setWhiteboardElements([]);
    setShowUpload(false);
  }, [sendMessage, disconnect]);

  // Send an image to the AI
  const sendImage = useCallback(
    (base64: string, mimeType: string) => {
      sendMessage({
        type: "image_upload",
        image_base64: base64,
        mime_type: mimeType,
      });
      setShowUpload(false);
    },
    [sendMessage]
  );

  return {
    status,
    aiState,
    error,
    isConnected,
    whiteboardVisible,
    whiteboardTitle,
    whiteboardElements,
    showUpload,
    uploadType,
    uploadMessage,
    transcript,
    startSession,
    endSession,
    sendImage,
  };
}