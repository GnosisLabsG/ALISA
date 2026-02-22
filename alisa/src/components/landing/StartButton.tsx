// src/components/landing/StartButton.tsx

"use client";

import { Mic, Loader2, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";

export type StartButtonState = "idle" | "processing" | "ready" | "starting";

interface StartButtonProps {
  state: StartButtonState;
  onClick: () => void;
  disabled?: boolean;
}

const config: Record<
  StartButtonState,
  { label: string; icon: React.ElementType; pulse: boolean }
> = {
  idle: { label: "Start Session", icon: Mic, pulse: false },
  processing: { label: "Processing...", icon: Loader2, pulse: false },
  ready: { label: "Start Session", icon: Sparkles, pulse: true },
  starting: { label: "Connecting...", icon: Loader2, pulse: false },
};

export function StartButton({ state, onClick, disabled }: StartButtonProps) {
  const { label, icon: Icon, pulse } = config[state];
  const isLoading = state === "processing" || state === "starting";

  return (
    <div className="flex flex-col items-center gap-4">
      {/* Glow ring behind the button */}
      <div className="relative">
        {pulse && (
          <div className="absolute inset-0 -m-2 animate-pulse rounded-full bg-blue-500/20 blur-xl" />
        )}

        <button
          onClick={onClick}
          disabled={disabled || isLoading}
          className={cn(
            "relative flex items-center justify-center",
            "h-36 w-36 rounded-full",
            "text-lg font-semibold text-white",
            "transition-all duration-300",
            "shadow-lg hover:shadow-xl",
            "disabled:cursor-not-allowed disabled:opacity-60",
            "focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-500/50",
            // Default gradient
            state === "idle" &&
              "bg-gradient-to-br from-blue-500 to-blue-600 hover:from-blue-600 hover:to-blue-700 hover:scale-105 active:scale-100",
            // Processing
            state === "processing" &&
              "bg-gradient-to-br from-zinc-400 to-zinc-500",
            // Ready — vibrant
            state === "ready" &&
              "bg-gradient-to-br from-blue-500 to-indigo-600 hover:from-blue-600 hover:to-indigo-700 hover:scale-105 active:scale-100",
            // Starting
            state === "starting" &&
              "bg-gradient-to-br from-blue-500 to-blue-600"
          )}
        >
          <div className="flex flex-col items-center gap-1.5">
            <Icon
              className={cn(
                "h-8 w-8",
                isLoading && "animate-spin"
              )}
            />
            <span className="text-sm">{label}</span>
          </div>
        </button>
      </div>

      {/* Subtitle */}
      <p className="text-xs text-zinc-400 text-center max-w-[200px]">
        {state === "idle" && "Select documents or just start talking"}
        {state === "processing" && "Preparing your AI teacher..."}
        {state === "ready" && "Your AI teacher is ready!"}
        {state === "starting" && "Connecting to ALISA..."}
      </p>
    </div>
  );
}