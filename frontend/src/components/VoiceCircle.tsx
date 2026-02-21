"use client";

import type { AIState } from "@/lib/types";

interface VoiceCircleProps {
  aiState: AIState;
  compact?: boolean; // Smaller version when whiteboard is visible
  onEndSession: () => void;
}

export function VoiceCircle({ aiState, compact = false, onEndSession }: VoiceCircleProps) {
  const size = compact ? "w-20 h-20" : "w-40 h-40";
  const textSize = compact ? "text-xs" : "text-sm";

  const stateLabel = {
    idle: "Listening...",
    listening: "Listening...",
    thinking: "Thinking...",
    speaking: "Speaking...",
  }[aiState];

  // Ring animation classes based on state
  const ringAnimation = {
    idle: "animate-pulse opacity-30",
    listening: "animate-pulse opacity-50",
    thinking: "animate-spin opacity-60",
    speaking: "animate-ping-slow opacity-70",
  }[aiState];

  const innerGlow = {
    idle: "bg-indigo-500/20",
    listening: "bg-indigo-500/30",
    thinking: "bg-amber-500/30",
    speaking: "bg-indigo-500/50",
  }[aiState];

  const borderColor = {
    idle: "border-indigo-400/40",
    listening: "border-indigo-400/60",
    thinking: "border-amber-400/60",
    speaking: "border-indigo-400/80",
  }[aiState];

  return (
    <div className="flex flex-col items-center gap-4">
      {/* Main circle */}
      <div className="relative flex items-center justify-center">
        {/* Outer animated ring */}
        <div
          className={`absolute rounded-full ${
            compact ? "w-28 h-28" : "w-52 h-52"
          } ${ringAnimation} border-2 ${borderColor}`}
        />

        {/* Middle glow ring */}
        <div
          className={`absolute rounded-full ${
            compact ? "w-24 h-24" : "w-48 h-48"
          } ${innerGlow} transition-all duration-500`}
        />

        {/* Core circle */}
        <div
          className={`relative ${size} rounded-full border-2 ${borderColor} 
            backdrop-blur-sm bg-slate-900/60 flex items-center justify-center
            transition-all duration-300 shadow-2xl`}
        >
          {/* Pulsing dots for speaking state */}
          {aiState === "speaking" && (
            <div className="flex gap-1.5">
              {[0, 1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="w-2 h-2 bg-indigo-400 rounded-full animate-bounce"
                  style={{ animationDelay: `${i * 0.15}s` }}
                />
              ))}
            </div>
          )}

          {/* Thinking spinner */}
          {aiState === "thinking" && (
            <div className="w-8 h-8 border-2 border-amber-400/40 border-t-amber-400 rounded-full animate-spin" />
          )}

          {/* Idle/listening - mic icon */}
          {(aiState === "idle" || aiState === "listening") && (
            <svg
              className={`${compact ? "w-6 h-6" : "w-10 h-10"} text-indigo-400/80`}
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={1.5}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M12 18.75a6 6 0 006-6v-1.5m-6 7.5a6 6 0 01-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 01-3-3V4.5a3 3 0 116 0v8.25a3 3 0 01-3 3z"
              />
            </svg>
          )}
        </div>
      </div>

      {/* State label */}
      <span className={`${textSize} text-slate-400 font-medium tracking-wide`}>
        {stateLabel}
      </span>

      {/* End session button */}
      {!compact && (
        <button
          onClick={onEndSession}
          className="mt-4 px-5 py-2 rounded-full text-sm text-red-400/80 
            border border-red-400/20 hover:border-red-400/50 hover:text-red-400
            transition-all duration-200 hover:bg-red-400/5"
        >
          End Session
        </button>
      )}
    </div>
  );
}