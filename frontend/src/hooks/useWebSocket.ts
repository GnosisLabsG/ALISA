"use client";

import { useCallback, useRef, useState } from "react";
import type { ClientMessage, ServerEvent } from "@/lib/types";

const WS_URL = process.env.NEXT_PUBLIC_BACKEND_WS_URL || "ws://localhost:8000/ws";

interface UseWebSocketOptions {
  onServerEvent: (event: ServerEvent) => void;
  onAudioData: (data: ArrayBuffer) => void;
  onConnected?: () => void;
  onDisconnected?: () => void;
}

export function useWebSocket({
  onServerEvent,
  onAudioData,
  onConnected,
  onDisconnected,
}: UseWebSocketOptions) {
  const wsRef = useRef<WebSocket | null>(null);
  const [isConnected, setIsConnected] = useState(false);

  const connect = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) return;

    const ws = new WebSocket(WS_URL);
    ws.binaryType = "arraybuffer";

    ws.onopen = () => {
      setIsConnected(true);
      onConnected?.();
    };

    ws.onmessage = (event: MessageEvent) => {
      if (event.data instanceof ArrayBuffer) {
        // Binary frame = audio from Gemini
        onAudioData(event.data);
      } else if (typeof event.data === "string") {
        // Text frame = JSON control message
        try {
          const parsed = JSON.parse(event.data) as ServerEvent;
          onServerEvent(parsed);
        } catch (e) {
          console.error("Failed to parse server message:", e);
        }
      }
    };

    ws.onclose = () => {
      setIsConnected(false);
      wsRef.current = null;
      onDisconnected?.();
    };

    ws.onerror = (e) => {
      console.error("WebSocket error:", e);
    };

    wsRef.current = ws;
  }, [onServerEvent, onAudioData, onConnected, onDisconnected]);

  const disconnect = useCallback(() => {
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
      setIsConnected(false);
    }
  }, []);

  const sendMessage = useCallback((msg: ClientMessage) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(msg));
    }
  }, []);

  const sendAudio = useCallback((data: ArrayBuffer) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(data);
    }
  }, []);

  return {
    isConnected,
    connect,
    disconnect,
    sendMessage,
    sendAudio,
  };
}