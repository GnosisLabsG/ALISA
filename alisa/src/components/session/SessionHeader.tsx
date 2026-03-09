// alisa/src/components/session/SessionHeader.tsx

"use client";

import { ArrowLeft } from "lucide-react";
import type { SessionStatus } from "@/hooks/useLiveSession.types";
import { cn } from "@/lib/utils";

interface SessionHeaderProps {
  status: SessionStatus;
  onBack: () => void;
}

const statusConfig: Record<
  SessionStatus,
  { label: string; color: string; dot: string }
> = {
  idle: { label: "Ready", color: "text-zinc-400", dot: "bg-zinc-400" },
  starting: { label: "Starting...", color: "text-amber-500", dot: "bg-amber-500" },
  connecting: { label: "Connecting...", color: "text-amber-500", dot: "bg-amber-500 animate-pulse" },
  connected: { label: "Live", color: "text-emerald-500", dot: "bg-emerald-500" },
  reconnecting: { label: "Reconnecting...", color: "text-amber-500", dot: "bg-amber-500 animate-pulse" },
  error: { label: "Disconnected", color: "text-red-500", dot: "bg-red-500" },
  ended: { label: "Ended", color: "text-zinc-400", dot: "bg-zinc-400" },
};

export function SessionHeader({ status, onBack }: SessionHeaderProps) {
  const cfg = statusConfig[status];

  return (
    <header className="flex items-center justify-between px-3 sm:px-6 py-2.5 sm:py-3">
      <button
        onClick={onBack}
        className="flex items-center gap-1.5 text-sm text-zinc-500 hover:text-zinc-700 transition-colors"
      >
        <ArrowLeft className="h-4 w-4" />
        <span className="hidden sm:inline">Back</span>
      </button>

      <div className="flex items-center gap-1.5 sm:gap-2">
        <div className="flex h-6 sm:h-7 items-center justify-center rounded-lg bg-blue-500 px-1.5 sm:px-2 text-white text-[10px] sm:text-xs font-bold">
          A
        </div>
        <span className="text-xs sm:text-sm font-semibold tracking-tight">ALISA</span>
      </div>

      <div className={cn("flex items-center gap-1.5 text-[10px] sm:text-xs font-medium", cfg.color)}>
        <div className={cn("h-1.5 w-1.5 rounded-full", cfg.dot)} />
        <span className="hidden xs:inline">{cfg.label}</span>
        {/* Show abbreviated on very small screens */}
        <span className="xs:hidden">
          {status === "connected" ? "Live" : status === "reconnecting" ? "..." : cfg.label}
        </span>
      </div>
    </header>
  );
}