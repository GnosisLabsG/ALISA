// alisa/src/components/landing/StartButton.tsx

"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

export type StartButtonState = "idle" | "processing" | "ready" | "starting";

interface StartButtonProps {
  state: StartButtonState;
  onClick: () => void;
  disabled?: boolean;
}

export function StartButton({ state, onClick, disabled }: StartButtonProps) {
  const isLoading = state === "processing" || state === "starting";
  const isStarting = state === "starting";

  // Stagger ripple rings after the initial press animation
  const [showRipples, setShowRipples] = useState(false);
  useEffect(() => {
    if (isStarting) {
      const t = setTimeout(() => setShowRipples(true), 150);
      return () => clearTimeout(t);
    }
    setShowRipples(false);
  }, [isStarting]);

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="relative">
        {/* ---- Ripple rings (only while connecting) ---- */}
        {showRipples &&
          [0, 1, 2].map((i) => (
            <div
              key={i}
              className="absolute inset-0 -m-2 rounded-full border border-violet-300/40"
              style={{
                animation: `rippleExpand 2.4s cubic-bezier(0.22, 1, 0.36, 1) ${i * 0.6}s infinite`,
              }}
            />
          ))}

        {/* ---- Outer glow — intensifies while connecting ---- */}
        <div
          className={cn(
            "absolute inset-0 -m-4 rounded-full blur-2xl transition-opacity duration-700",
            "bg-gradient-to-br from-violet-300/40 via-pink-200/30 to-violet-300/40",
            isStarting
              ? "opacity-100"
              : state === "ready"
                ? "opacity-100 animate-pulse"
                : "opacity-0 group-hover:opacity-100"
          )}
        />

        <button
          onClick={onClick}
          disabled={disabled || isLoading}
          className={cn(
            "group relative flex items-center justify-center rounded-full cursor-pointer",
            "h-40 w-40 sm:h-52 sm:w-52",
            "border border-white/50 overflow-hidden",
            "transition-all duration-500",
            "hover:scale-105",
            "active:scale-100",
            "disabled:cursor-not-allowed disabled:hover:scale-100",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50",
            state === "ready" && "ring-2 ring-violet-400/40",
            // Contracts slightly while connecting — "charging up"
            isStarting && "scale-[0.97]"
          )}
          style={{ boxShadow: "rgba(0, 0, 0, 0.1) 0px 10px 50px" }}
        >
          {/* ---- Fog layer 1 — speeds up while connecting ---- */}
          <div
            className={cn(
              "absolute inset-0",
              isStarting ? "opacity-95" : "opacity-80"
            )}
            style={{
              background:
                "radial-gradient(circle at 30% 40%, rgba(196,181,253,0.6), transparent 60%), " +
                "radial-gradient(circle at 70% 60%, rgba(253,164,175,0.5), transparent 60%), " +
                "radial-gradient(circle at 50% 50%, rgba(243,232,255,0.8), transparent 70%)",
              animation: isStarting
                ? "fogDrift 3s ease-in-out infinite alternate"
                : "fogDrift 8s ease-in-out infinite alternate",
            }}
          />

          {/* ---- Fog layer 2 ---- */}
          <div
            className={cn(
              "absolute inset-0",
              isStarting ? "opacity-80" : "opacity-60"
            )}
            style={{
              background:
                "radial-gradient(circle at 60% 30%, rgba(233,213,255,0.7), transparent 55%), " +
                "radial-gradient(circle at 40% 70%, rgba(253,164,175,0.4), transparent 55%)",
              animation: isStarting
                ? "fogDrift 2s ease-in-out infinite alternate-reverse"
                : "fogDrift 6s ease-in-out infinite alternate-reverse",
            }}
          />

          {/* ---- Energy pulse — only while connecting ---- */}
          {isStarting && (
            <div
              className="absolute inset-0 opacity-60"
              style={{
                background:
                  "radial-gradient(circle at 50% 50%, rgba(167,139,250,0.5), transparent 50%)",
                animation: "orbPulse 1.2s ease-in-out infinite",
              }}
            />
          )}

          {/* ---- Frost overlay ---- */}
          <div className="absolute inset-0 bg-white/20 backdrop-blur-[2px]" />

          {/* ---- Rotating conic border glow while connecting ---- */}
          {isStarting && (
            <div
              className="absolute inset-0 -m-px rounded-full animate-spin"
              style={{
                animationDuration: "2s",
                background:
                  "conic-gradient(from 0deg, transparent 60%, rgba(196,181,253,0.6) 80%, transparent 100%)",
              }}
            >
              <div className="absolute inset-[2px] rounded-full bg-white/20 backdrop-blur-[2px]" />
            </div>
          )}

          {/* ---- Label ---- */}
          <div className="relative z-10 flex flex-col items-center gap-1.5">
            {isStarting ? (
              <>
                <div className="flex items-center gap-1">
                  {[0, 1, 2].map((i) => (
                    <div
                      key={i}
                      className="h-2 w-2 rounded-full bg-violet-500/70"
                      style={{
                        animation: `dotBounce 1s ease-in-out ${i * 0.15}s infinite`,
                      }}
                    />
                  ))}
                </div>
                <span className="text-[11px] sm:text-xs font-medium text-zinc-500/80 animate-pulse">
                  Connecting
                </span>
              </>
            ) : (
              <span
                className={cn(
                  "font-semibold text-zinc-700 transition-all duration-300",
                  isLoading
                    ? "text-xs sm:text-sm"
                    : "text-[30px] sm:text-[38px]"
                )}
              >
                {state === "processing" ? "Processing..." : "ALISA"}
              </span>
            )}
          </div>
        </button>
      </div>
    </div>
  );
}