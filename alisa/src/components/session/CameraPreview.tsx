// src/components/session/CameraPreview.tsx
//
// Small picture-in-picture camera preview that shows what the AI is seeing.
// Renders a live <video> element fed by the CameraEngine's MediaStream.
// Fixed position in the corner — doesn't interfere with other UI.

"use client";

import { useEffect, useRef } from "react";
import { CameraOff } from "lucide-react";
import { cn } from "@/lib/utils";

interface CameraPreviewProps {
  stream: MediaStream | null;
  /** Position the preview in a specific corner */
  position?: "top-left" | "top-right" | "bottom-left" | "bottom-right";
  /** Called when user taps the X to dismiss */
  onClose?: () => void;
}

export function CameraPreview({
  stream,
  position = "top-right",
  onClose,
}: CameraPreviewProps) {
  const videoRef = useRef<HTMLVideoElement>(null);

  // Bind the MediaStream to the <video> element
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (stream) {
      video.srcObject = stream;
      video.play().catch(() => {
        // Autoplay might be blocked — that's okay, it's just a preview
      });
    } else {
      video.srcObject = null;
    }

    return () => {
      video.srcObject = null;
    };
  }, [stream]);

  if (!stream) return null;

  const positionClasses = {
    "top-left": "top-3 left-3",
    "top-right": "top-3 right-3",
    "bottom-left": "bottom-3 left-3",
    "bottom-right": "bottom-3 right-3",
  };

  return (
    <div
      className={cn(
        "fixed z-30 animate-in fade-in zoom-in-90 duration-300",
        positionClasses[position]
      )}
    >
      <div className="relative overflow-hidden rounded-2xl border border-white/40 shadow-xl backdrop-blur-sm">
        {/* Live video feed */}
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className="h-[90px] w-[120px] sm:h-[108px] sm:w-[144px] object-cover bg-black"
        />

        {/* "LIVE" badge */}
        <div className="absolute top-1.5 left-1.5 flex items-center gap-1 rounded-md bg-red-500/90 px-1.5 py-0.5 backdrop-blur-sm">
          <div className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
          <span className="text-[9px] font-bold uppercase text-white">Live</span>
        </div>

        {/* Close button */}
        {onClose && (
          <button
            onClick={onClose}
            className="absolute top-1.5 right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-sm transition-colors hover:bg-black/70"
            title="Turn off camera"
          >
            <CameraOff className="h-2.5 w-2.5" />
          </button>
        )}
      </div>
    </div>
  );
}