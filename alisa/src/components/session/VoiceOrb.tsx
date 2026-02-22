// src/components/session/VoiceOrb.tsx
//
// Animated circle that represents the AI during a live session.
// - Idle: subtle breathing animation
// - Speaking: pulses with audio output
// - Thinking: rotating gradient ring
// - micLevel drives a subtle ring around the orb when user talks

"use client";

import { cn } from "@/lib/utils";
import type { AISpeakingState } from "@/hooks/useLiveSession.types";

interface VoiceOrbProps {
  aiState: AISpeakingState;
  micLevel: number; // 0-1
  compact?: boolean; // shrink when whiteboard is visible
}

export function VoiceOrb({ aiState, micLevel, compact }: VoiceOrbProps) {
  // Scale the mic ring based on input volume
  const micRingScale = 1 + micLevel * 0.3;
  const micRingOpacity = Math.min(micLevel * 2, 0.6);

  return (
    <div
      className={cn(
        "relative flex items-center justify-center transition-all duration-500",
        compact ? "h-24 w-24" : "h-44 w-44 sm:h-52 sm:w-52"
      )}
    >
      {/* Mic level ring — shows when user is speaking */}
      <div
        className="absolute inset-0 rounded-full bg-blue-400/20 transition-transform duration-100"
        style={{
          transform: `scale(${micRingScale})`,
          opacity: micRingOpacity,
        }}
      />

      {/* Outer glow — AI speaking pulse */}
      {aiState === "speaking" && (
        <div className="absolute inset-0 -m-3 animate-pulse rounded-full bg-blue-500/15 blur-xl" />
      )}

      {/* Thinking spinner ring */}
      {aiState === "thinking" && (
        <div className="absolute inset-0 -m-2">
          <div className="h-full w-full animate-spin rounded-full border-2 border-transparent border-t-blue-500 border-r-blue-400" />
        </div>
      )}

      {/* Main orb */}
      <div
        className={cn(
          "relative flex items-center justify-center rounded-full transition-all duration-300",
          compact ? "h-20 w-20" : "h-36 w-36 sm:h-44 sm:w-44",
          // State-based styles
          aiState === "idle" &&
            "bg-gradient-to-br from-blue-500 to-indigo-600 shadow-lg shadow-blue-500/20",
          aiState === "speaking" &&
            "bg-gradient-to-br from-blue-400 to-indigo-500 shadow-xl shadow-blue-500/30 scale-105",
          aiState === "thinking" &&
            "bg-gradient-to-br from-blue-500 to-purple-600 shadow-lg shadow-purple-500/20"
        )}
      >
        {/* Inner content */}
        <div className="flex flex-col items-center gap-1 text-white">
          {/* Sound wave bars when speaking */}
          {aiState === "speaking" && (
            <div className="flex items-end gap-1">
              {[1, 2, 3, 4, 5].map((i) => (
                <div
                  key={i}
                  className="w-1 rounded-full bg-white/80"
                  style={{
                    height: `${12 + Math.random() * 16}px`,
                    animation: `soundBar ${0.3 + i * 0.1}s ease-in-out infinite alternate`,
                  }}
                />
              ))}
            </div>
          )}

          {/* Dots when thinking */}
          {aiState === "thinking" && (
            <div className="flex gap-1.5">
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  className="h-2 w-2 rounded-full bg-white/80 animate-bounce"
                  style={{ animationDelay: `${i * 0.15}s` }}
                />
              ))}
            </div>
          )}

          {/* Subtle icon when idle */}
          {aiState === "idle" && (
            <div className="flex items-end gap-0.5 opacity-50">
              {[8, 14, 10, 16, 8].map((h, i) => (
                <div
                  key={i}
                  className="w-0.5 rounded-full bg-white/60"
                  style={{ height: `${h}px` }}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Status label below orb */}
      <span
        className={cn(
          "absolute -bottom-7 left-1/2 -translate-x-1/2 text-xs font-medium transition-opacity",
          compact ? "text-[10px] -bottom-5" : "text-xs",
          aiState === "idle"
            ? "text-zinc-400"
            : aiState === "speaking"
              ? "text-blue-500"
              : "text-purple-500"
        )}
      >
        {aiState === "idle" && "Listening..."}
        {aiState === "speaking" && "Speaking"}
        {aiState === "thinking" && "Thinking..."}
      </span>
    </div>
  );
}