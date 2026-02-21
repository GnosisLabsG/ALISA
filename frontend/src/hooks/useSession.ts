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

  // Audio refs
  const micRef = useRef<MicrophoneCapture | null>(null);
  const playerRef = useRef<AudioPlayer | null>(null);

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

  // Start a tutoring session
  const startSession = useCallback(
    async (documentId?: string | null, namespace?: string | null) => {
      setError(null);
      setStatus("preparing");
      setTranscript([]);
      setWhiteboardVisible(false);
      setWhiteboardElements([]);
      setShowUpload(false);

      // Connect WebSocket
      connect();

      // Wait a moment for WS to open, then send start
      // (In production, use onConnected callback)
      await new Promise((r) => setTimeout(r, 500));

      setStatus("connecting");
      sendMessage({
        type: "session_start",
        document_id: documentId,
        namespace: namespace,
      });

      // Start microphone capture
      try {
        const mic = new MicrophoneCapture();
        await mic.start((audioData) => {
          sendAudio(audioData);
        });
        micRef.current = mic;
      } catch (e) {
        console.error("Microphone error:", e);
        setError("Failed to access microphone. Please check permissions.");
        setStatus("error");
      }
    },
    [connect, sendMessage, sendAudio]
  );

  // End the session
  const endSession = useCallback(() => {
    // Stop mic
    micRef.current?.stop();
    micRef.current = null;

    // Stop audio playback
    playerRef.current?.interrupt();

    // Tell backend
    sendMessage({ type: "session_end" });
    disconnect();

    // Reset state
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
    // State
    status,
    aiState,
    error,
    isConnected,

    // Whiteboard
    whiteboardVisible,
    whiteboardTitle,
    whiteboardElements,

    // Upload
    showUpload,
    uploadType,
    uploadMessage,

    // Transcript
    transcript,

    // Actions
    startSession,
    endSession,
    sendImage,
  };
}