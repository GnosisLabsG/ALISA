// alisa/src/components/session/SessionOverlay.tsx
//
// Full-screen overlay for connecting, error, and ended states.
// Responsive: proper padding and sizing on all screens.

"use client";

import { Loader2, AlertCircle, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { SessionStatus } from "@/hooks/useLiveSession.types";

interface SessionOverlayProps {
  status: SessionStatus;
  error: string | null;
  onRetry: () => void;
  onBack: () => void;
}

export function SessionOverlay({ status, error, onRetry, onBack }: SessionOverlayProps) {
  if (status === "connected") return null;

  return (
    <div className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-white/90 backdrop-blur-sm dark:bg-zinc-950/90 px-6">
      {/* Connecting */}
      {(status === "starting" || status === "connecting" || status === "reconnecting") && (
        <>
          <Loader2 className="h-8 w-8 sm:h-10 sm:w-10 animate-spin text-blue-500" />
          <p className="text-sm text-zinc-600 text-center">
            {status === "starting" && "Preparing your session..."}
            {status === "connecting" && "Connecting to ALISA..."}
            {status === "reconnecting" && "Reconnecting..."}
          </p>
        </>
      )}

      {/* Error */}
      {status === "error" && (
        <>
          <AlertCircle className="h-8 w-8 sm:h-10 sm:w-10 text-red-500" />
          <p className="text-sm text-red-600 text-center max-w-xs">
            {error || "Something went wrong"}
          </p>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={onBack}>
              Go back
            </Button>
            <Button size="sm" onClick={onRetry}>
              Try again
            </Button>
          </div>
        </>
      )}

      {/* Ended */}
      {status === "ended" && (
        <>
          <CheckCircle2 className="h-8 w-8 sm:h-10 sm:w-10 text-emerald-500" />
          <p className="text-sm text-zinc-600">Session ended</p>
          <Button size="sm" onClick={onBack}>
            Back to home
          </Button>
        </>
      )}
    </div>
  );
}