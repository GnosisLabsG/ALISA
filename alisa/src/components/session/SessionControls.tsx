// src/components/session/SessionControls.tsx

"use client";

import { PhoneOff, PanelRightOpen, PanelRightClose, Camera, CameraOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface SessionControlsProps {
  onEnd: () => void;
  whiteboardVisible: boolean;
  onToggleWhiteboard: () => void;
  /** Whether the live camera is currently active */
  cameraActive?: boolean;
  /** Toggle camera on/off */
  onToggleCamera?: () => void;
}

export function SessionControls({
  onEnd,
  whiteboardVisible,
  onToggleWhiteboard,
  cameraActive,
  onToggleCamera,
}: SessionControlsProps) {
  return (
    <div className="flex items-center justify-center gap-3">
      {/* End session */}
      <Button
        variant="destructive"
        size="icon"
        onClick={onEnd}
        className="h-14 w-14 rounded-full shadow-lg"
        title="End session"
      >
        <PhoneOff className="h-5 w-5" />
      </Button>

      {/* Toggle whiteboard */}
      <Button
        variant="outline"
        size="icon"
        onClick={onToggleWhiteboard}
        className={cn(
          "h-11 w-11 rounded-full border-zinc-200 dark:border-zinc-700",
          whiteboardVisible && "bg-blue-50 border-blue-200 text-blue-600 dark:bg-blue-500/10 dark:border-blue-500/30"
        )}
        title={whiteboardVisible ? "Hide whiteboard" : "Show whiteboard"}
      >
        {whiteboardVisible ? (
          <PanelRightClose className="h-4 w-4" />
        ) : (
          <PanelRightOpen className="h-4 w-4" />
        )}
      </Button>

      {/* Toggle camera */}
      {onToggleCamera && (
        <Button
          variant="outline"
          size="icon"
          onClick={onToggleCamera}
          className={cn(
            "h-11 w-11 rounded-full border-zinc-200 dark:border-zinc-700",
            cameraActive && "bg-violet-50 border-violet-200 text-violet-600 dark:bg-violet-500/10 dark:border-violet-500/30"
          )}
          title={cameraActive ? "Turn off camera" : "Turn on camera"}
        >
          {cameraActive ? (
            <CameraOff className="h-4 w-4" />
          ) : (
            <Camera className="h-4 w-4" />
          )}
        </Button>
      )}
    </div>
  );
}