// src/components/session/SessionControls.tsx

"use client";

import { PhoneOff, Upload, PanelRightOpen, PanelRightClose } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface SessionControlsProps {
  onEnd: () => void;
  onUpload: () => void;
  whiteboardVisible: boolean;
  onToggleWhiteboard: () => void;
}

export function SessionControls({
  onEnd,
  onUpload,
  whiteboardVisible,
  onToggleWhiteboard,
}: SessionControlsProps) {
  return (
    <div className="flex items-center justify-center gap-3">
      {/* Upload document */}
      <Button
        variant="outline"
        size="icon"
        onClick={onUpload}
        className="h-11 w-11 rounded-full border-zinc-200 dark:border-zinc-700"
        title="Upload a document"
      >
        <Upload className="h-4 w-4" />
      </Button>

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
    </div>
  );
}