// src/components/session/DraggableOrb.tsx
//
// Compact draggable card that appears when the whiteboard is open.
// Contains the VoiceOrb (compact), status label, and control buttons
// all inside a single glass card. Draggable via pointer events.

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PhoneOff, X } from "lucide-react";
import { VoiceOrb } from "./VoiceOrb";
import { cn } from "@/lib/utils";
import type { AISpeakingState } from "@/hooks/useLiveSession.types";

interface DraggableOrbProps {
  aiState: AISpeakingState;
  micLevel: number;
  onEnd: () => void;
  onCloseWhiteboard: () => void;
}

export function DraggableOrb({
  aiState,
  micLevel,
  onEnd,
  onCloseWhiteboard,
}: DraggableOrbProps) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const isDragging = useRef(false);
  const dragStart = useRef({ pointerX: 0, pointerY: 0, origX: 0, origY: 0 });

  // Default position: bottom-right with some padding
  useEffect(() => {
    setPos({
      x: window.innerWidth - 190,
      y: window.innerHeight - 260,
    });
  }, []);

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (!pos) return;
      isDragging.current = true;
      dragStart.current = {
        pointerX: e.clientX,
        pointerY: e.clientY,
        origX: pos.x,
        origY: pos.y,
      };
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    },
    [pos]
  );

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    if (!isDragging.current) return;
    const dx = e.clientX - dragStart.current.pointerX;
    const dy = e.clientY - dragStart.current.pointerY;
    setPos({
      x: Math.max(8, Math.min(window.innerWidth - 180, dragStart.current.origX + dx)),
      y: Math.max(8, Math.min(window.innerHeight - 250, dragStart.current.origY + dy)),
    });
  }, []);

  const onPointerUp = useCallback(() => {
    isDragging.current = false;
  }, []);

  if (!pos) return null;

  return (
    <div
      className="fixed z-30 animate-in fade-in slide-in-from-bottom-4 duration-300"
      style={{ left: pos.x, top: pos.y }}
    >
      {/* Single glass card containing everything */}
      <div
        className={cn(
          "flex flex-col items-center gap-3 rounded-2xl border border-white/40 bg-white/60 px-5 pb-4 pt-4 shadow-xl backdrop-blur-xl",
          "cursor-grab touch-none select-none active:cursor-grabbing"
        )}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
      >
        {/* Orb — no status label here, we render it ourselves below */}
        <div className="relative">
          <VoiceOrb aiState={aiState} micLevel={micLevel} compact />
        </div>

        {/* Status label inside the card */}
        <span
          className={cn(
            "text-[11px] font-medium text-zinc-800",
            "-mt-1"
          )}
        >
          {aiState === "idle" && "Listening..."}
          {aiState === "speaking" && "Speaking"}
          {aiState === "thinking" && "Thinking..."}
        </span>

        {/* Control buttons inside the card */}
        <div className="flex items-center gap-2">
          <button
            onClick={(e) => { e.stopPropagation(); onEnd(); }}
            onPointerDown={(e) => e.stopPropagation()}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-red-500 text-white shadow-lg transition-all hover:bg-red-600 active:scale-95"
            title="End session"
          >
            <PhoneOff className="h-4 w-4" />
          </button>
          <button
            onClick={(e) => { e.stopPropagation(); onCloseWhiteboard(); }}
            onPointerDown={(e) => e.stopPropagation()}
            className="flex h-9 w-9 items-center justify-center rounded-full border border-white/40 bg-white/50 text-zinc-600 backdrop-blur-sm transition-all hover:bg-white/80"
            title="Close whiteboard"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}