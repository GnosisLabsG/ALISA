// alisa/src/components/session/VoiceOrb.tsx
//
// Animated orb that represents the AI during a live session.
// Uses the same fog gradient aesthetic as the StartButton so the
// transition from landing → session is seamless.
//
// States:
// - Idle: subtle breathing fog animation
// - Speaking: pulses with intensified fog + sound bars
// - Thinking: rotating ring + bouncing dots
// - micLevel drives a subtle ring when user talks
//
// Responsive: smaller on mobile, full size on sm+.

"use client";

import { cn } from "@/lib/utils";
import type { AISpeakingState } from "@/hooks/useLiveSession.types";

interface VoiceOrbProps {
  aiState: AISpeakingState;
  micLevel: number; // 0-1
  compact?: boolean; // shrink when whiteboard is open
}

export function VoiceOrb({ aiState, micLevel, compact }: VoiceOrbProps) {
  const micRingScale = 1 + micLevel * 0.3;
  const micRingOpacity = Math.min(micLevel * 2, 0.6);

  return (
    <div
      className={cn(
        "relative flex items-center justify-center transition-all duration-500",
        compact
          ? "h-28 w-28"
          : "h-36 w-36 sm:h-52 sm:w-52" // smaller on mobile, full on desktop
      )}
    >
      {/* Mic level ring */}
      <div
        className="absolute inset-0 rounded-full transition-transform duration-100"
        style={{
          background:
            "radial-gradient(circle, rgba(196,181,253,0.3), transparent 70%)",
          transform: `scale(${micRingScale})`,
          opacity: micRingOpacity,
        }}
      />

      {/* Outer glow — AI speaking pulse */}
      {aiState === "speaking" && (
        <div
          className="absolute inset-0 -m-4 animate-pulse rounded-full blur-2xl"
          style={{
            background:
              "radial-gradient(circle, rgba(196,181,253,0.4), rgba(253,164,175,0.2), transparent 70%)",
          }}
        />
      )}

      {/* Thinking spinner ring */}
      {aiState === "thinking" && (
        <div className="absolute inset-0 -m-2">
          <div
            className="h-full w-full animate-spin rounded-full border-2 border-transparent"
            style={{
              borderTopColor: "rgba(196,181,253,0.8)",
              borderRightColor: "rgba(253,164,175,0.5)",
            }}
          />
        </div>
      )}

      {/* Main orb — fog gradient matching StartButton */}
      <div
        className={cn(
          "relative flex items-center justify-center rounded-full overflow-hidden",
          "border border-white/50 transition-all duration-300",
          compact
            ? "h-24 w-24"
            : "h-32 w-32 sm:h-44 sm:w-44", // responsive inner orb
          aiState === "speaking" && "scale-105",
        )}
        style={{ boxShadow: "rgba(0, 0, 0, 0.1) 0px 10px 50px" }}
      >
        {/* Fog layer 1 */}
        <div
          className={cn(
            "absolute inset-0",
            aiState === "speaking" ? "opacity-90" : "opacity-80"
          )}
          style={{
            background:
              "radial-gradient(circle at 30% 40%, rgba(196,181,253,0.6), transparent 60%), " +
              "radial-gradient(circle at 70% 60%, rgba(253,164,175,0.5), transparent 60%), " +
              "radial-gradient(circle at 50% 50%, rgba(243,232,255,0.8), transparent 70%)",
            animation: "fogDrift 8s ease-in-out infinite alternate",
          }}
        />

        {/* Fog layer 2 */}
        <div
          className={cn(
            "absolute inset-0",
            aiState === "speaking" ? "opacity-70" : "opacity-60"
          )}
          style={{
            background:
              "radial-gradient(circle at 60% 30%, rgba(233,213,255,0.7), transparent 55%), " +
              "radial-gradient(circle at 40% 70%, rgba(253,164,175,0.4), transparent 55%)",
            animation: "fogDrift 6s ease-in-out infinite alternate-reverse",
          }}
        />

        {/* Frost overlay */}
        <div className="absolute inset-0 bg-white/20 backdrop-blur-[2px]" />

        {/* Inner content */}
        <div className="relative z-10 flex flex-col items-center gap-1">
          {/* Sound wave bars when speaking */}
          {aiState === "speaking" && (
            <div className="flex items-end gap-1">
              {[1, 2, 3, 4, 5].map((i) => (
                <div
                  key={i}
                  className="w-1 rounded-full bg-zinc-600/60"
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
                  className="h-2 w-2 rounded-full bg-zinc-600/60 animate-bounce"
                  style={{ animationDelay: `${i * 0.15}s` }}
                />
              ))}
            </div>
          )}

          {/* Subtle bars when idle */}
          {aiState === "idle" && (
            <div className="flex items-end gap-0.5 opacity-40">
              {[8, 14, 10, 16, 8].map((h, i) => (
                <div
                  key={i}
                  className="w-0.5 rounded-full bg-zinc-600/60"
                  style={{ height: `${h}px` }}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Status label — hidden in compact mode (DraggableOrb renders its own) */}
      {!compact && (
        <span
          className={cn(
            "absolute -bottom-7 left-1/2 -translate-x-1/2 text-xs font-medium transition-opacity",
            aiState === "idle" && "text-zinc-800",
            aiState === "speaking" && "text-zinc-800",
            aiState === "thinking" && "text-zinc-800"
          )}
        >
          {aiState === "idle" && "Listening..."}
          {aiState === "speaking" && "Speaking"}
          {aiState === "thinking" && "Thinking..."}
        </span>
      )}
    </div>
  );
}