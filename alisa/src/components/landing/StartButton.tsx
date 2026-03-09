// alisa/src/components/landing/StartButton.tsx

"use client";

import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

export type StartButtonState = "idle" | "processing" | "ready" | "starting";

interface StartButtonProps {
  state: StartButtonState;
  onClick: () => void;
  disabled?: boolean;
}

const labels: Record<StartButtonState, string> = {
  idle: "ALISA",
  processing: "Processing...",
  ready: "ALISA",
  starting: "Connecting...",
};

export function StartButton({ state, onClick, disabled }: StartButtonProps) {
  const isLoading = state === "processing" || state === "starting";

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="relative">
        {/* Outer glow */}
        <div
          className={cn(
            "absolute inset-0 -m-4 rounded-full blur-2xl transition-opacity duration-700",
            "bg-gradient-to-br from-violet-300/40 via-pink-200/30 to-violet-300/40",
            state === "ready"
              ? "opacity-100 animate-pulse"
              : "opacity-0 group-hover:opacity-100"
          )}
        />

        <button
          onClick={onClick}
          disabled={disabled || isLoading}
          className={cn(
            "group relative flex items-center justify-center rounded-full cursor-pointer",
            // Responsive sizing: 160px on mobile, 208px on sm+
            "h-40 w-40 sm:h-52 sm:w-52",
            "border border-white/50 overflow-hidden",
            "transition-all duration-300",
            "hover:scale-105",
            "active:scale-100",
            "disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:scale-100",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50",
            state === "ready" && "ring-2 ring-violet-400/40"
          )}
          style={{ boxShadow: "rgba(0, 0, 0, 0.1) 0px 10px 50px" }}
        >
          {/* Animated fog gradient background */}
          <div
            className="absolute inset-0 opacity-80"
            style={{
              background:
                "radial-gradient(circle at 30% 40%, rgba(196,181,253,0.6), transparent 60%), " +
                "radial-gradient(circle at 70% 60%, rgba(253,164,175,0.5), transparent 60%), " +
                "radial-gradient(circle at 50% 50%, rgba(243,232,255,0.8), transparent 70%)",
              animation: "fogDrift 8s ease-in-out infinite alternate",
            }}
          />

          {/* Second layer for depth */}
          <div
            className="absolute inset-0 opacity-60"
            style={{
              background:
                "radial-gradient(circle at 60% 30%, rgba(233,213,255,0.7), transparent 55%), " +
                "radial-gradient(circle at 40% 70%, rgba(253,164,175,0.4), transparent 55%)",
              animation: "fogDrift 6s ease-in-out infinite alternate-reverse",
            }}
          />

          {/* Frost overlay */}
          <div className="absolute inset-0 bg-white/20 backdrop-blur-[2px]" />

          {/* Label */}
          <div className="relative z-10 flex flex-col items-center gap-1">
            {isLoading && (
              <Loader2 className="h-5 w-5 sm:h-6 sm:w-6 animate-spin text-violet-500" />
            )}
            <span
              className={cn(
                "font-semibold text-zinc-700",
                isLoading ? "text-xs sm:text-sm" : "text-[30px] sm:text-[38px]"
              )}
            >
              {labels[state]}
            </span>
          </div>
        </button>
      </div>
    </div>
  );
}