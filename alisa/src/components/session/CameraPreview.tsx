// src/components/session/CameraPreview.tsx
//
// Draggable, resizable picture-in-picture camera preview.
// Shows the student what the AI is seeing from their live camera.
//
// Features:
//   - Drag to reposition anywhere on screen
//   - Expand/collapse toggle for a larger view
//   - Clamps to viewport on resize/orientation change
//   - "LIVE" badge + close button
//   - Tap = toggle expand, drag = reposition (distinguished by movement threshold)

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CameraOff, Maximize2, Minimize2 } from "lucide-react";
import { cn } from "@/lib/utils";

interface CameraPreviewProps {
  stream: MediaStream | null;
  /** Starting corner before user drags */
  position?: "top-left" | "top-right" | "bottom-left" | "bottom-right";
  /** Called when user taps the X to dismiss */
  onClose?: () => void;
}

// Sizes for compact and expanded modes
const SIZE = {
  compact: { w: 120, h: 90, smW: 144, smH: 108 },
  expanded: { w: 256, h: 192, smW: 320, smH: 240 },
} as const;

const VIEWPORT_PAD = 12;

/** Clamp a point within viewport bounds */
function clampToViewport(x: number, y: number, w: number, h: number) {
  return {
    x: Math.max(VIEWPORT_PAD, Math.min(window.innerWidth - w - VIEWPORT_PAD, x)),
    y: Math.max(VIEWPORT_PAD, Math.min(window.innerHeight - h - VIEWPORT_PAD, y)),
  };
}

/** Get initial position from a named corner */
function cornerPosition(
  corner: "top-left" | "top-right" | "bottom-left" | "bottom-right",
  w: number,
  h: number
) {
  const pad = VIEWPORT_PAD;
  switch (corner) {
    case "top-left":
      return { x: pad, y: pad };
    case "top-right":
      return { x: window.innerWidth - w - pad, y: pad };
    case "bottom-left":
      return { x: pad, y: window.innerHeight - h - pad };
    case "bottom-right":
      return { x: window.innerWidth - w - pad, y: window.innerHeight - h - pad };
  }
}

export function CameraPreview({
  stream,
  position = "top-right",
  onClose,
}: CameraPreviewProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);

  // Drag state
  const isDragging = useRef(false);
  const didDrag = useRef(false);
  const dragStart = useRef({ pointerX: 0, pointerY: 0, origX: 0, origY: 0 });

  // Current dimensions based on expanded state (use sm sizes as base for logic)
  const currentW = expanded ? SIZE.expanded.smW : SIZE.compact.smW;
  const currentH = expanded ? SIZE.expanded.smH : SIZE.compact.smH;

  // Set initial position on mount
  useEffect(() => {
    if (!stream) return;
    const w = SIZE.compact.smW;
    const h = SIZE.compact.smH;
    setPos(cornerPosition(position, w, h));
  }, [stream, position]);

  // Bind the MediaStream to the <video> element
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (stream) {
      video.srcObject = stream;
      video.play().catch(() => {});
    } else {
      video.srcObject = null;
    }

    return () => {
      video.srcObject = null;
    };
  }, [stream]);

  // Clamp position when viewport resizes, orientation changes, or expanded toggles
  useEffect(() => {
    if (!pos) return;
    setPos((prev) => {
      if (!prev) return prev;
      return clampToViewport(prev.x, prev.y, currentW, currentH);
    });
  }, [expanded, currentW, currentH]);

  useEffect(() => {
    const handleResize = () => {
      setPos((prev) => {
        if (!prev) return prev;
        return clampToViewport(prev.x, prev.y, currentW, currentH);
      });
    };
    window.addEventListener("resize", handleResize);
    window.addEventListener("orientationchange", handleResize);
    return () => {
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("orientationchange", handleResize);
    };
  }, [currentW, currentH]);

  // --- Drag handlers ---
  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (!pos) return;
      // Don't initiate drag from buttons
      if ((e.target as HTMLElement).closest("button")) return;

      isDragging.current = true;
      didDrag.current = false;
      dragStart.current = {
        pointerX: e.clientX,
        pointerY: e.clientY,
        origX: pos.x,
        origY: pos.y,
      };
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    },
    [pos]
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!isDragging.current) return;
      const dx = e.clientX - dragStart.current.pointerX;
      const dy = e.clientY - dragStart.current.pointerY;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
        didDrag.current = true;
      }
      const clamped = clampToViewport(
        dragStart.current.origX + dx,
        dragStart.current.origY + dy,
        currentW,
        currentH
      );
      setPos(clamped);
    },
    [currentW, currentH]
  );

  const onPointerUp = useCallback(() => {
    isDragging.current = false;
    didDrag.current = false;
  }, []);

  const handleToggleExpand = useCallback(() => {
    setExpanded((prev) => {
      const next = !prev;
      // Adjust position so the preview doesn't fly off screen
      setPos((p) => {
        if (!p) return p;
        const w = next ? SIZE.expanded.smW : SIZE.compact.smW;
        const h = next ? SIZE.expanded.smH : SIZE.compact.smH;
        return clampToViewport(p.x, p.y, w, h);
      });
      return next;
    });
  }, []);

  if (!stream) return null;

  return (
    <div
      className={cn(
        "fixed z-30 touch-none select-none transition-opacity duration-300",
        pos ? "opacity-100 animate-in fade-in zoom-in-90" : "opacity-0 pointer-events-none"
      )}
      style={{
        left: pos?.x ?? 0,
        top: pos?.y ?? 0,
        cursor: isDragging.current ? "grabbing" : "grab",
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
    >
      <div
        className={cn(
          "relative overflow-hidden rounded-2xl border border-white/40 shadow-xl backdrop-blur-sm transition-all duration-300 ease-out",
          expanded ? "rounded-3xl" : "rounded-2xl"
        )}
      >
        {/* Live video feed */}
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className={cn(
            "object-cover bg-black transition-all duration-300 ease-out",
            expanded
              ? "h-[192px] w-[256px] sm:h-[240px] sm:w-[320px]"
              : "h-[90px] w-[120px] sm:h-[108px] sm:w-[144px]"
          )}
        />

        {/* "LIVE" badge */}
        <div className="absolute top-1.5 left-1.5 flex items-center gap-1 rounded-md bg-red-500/90 px-1.5 py-0.5 backdrop-blur-sm">
          <div className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
          <span className="text-[9px] font-bold uppercase text-white">Live</span>
        </div>

        {/* Top-right action buttons */}
        <div className="absolute top-1.5 right-1.5 flex items-center gap-1">
          {/* Expand / collapse */}
          <button
            onClick={(e) => {
              e.stopPropagation();
              handleToggleExpand();
            }}
            className="flex h-5 w-5 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-sm transition-colors hover:bg-black/70"
            title={expanded ? "Shrink preview" : "Expand preview"}
          >
            {expanded ? (
              <Minimize2 className="h-2.5 w-2.5" />
            ) : (
              <Maximize2 className="h-2.5 w-2.5" />
            )}
          </button>

          {/* Close button */}
          {onClose && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onClose();
              }}
              className="flex h-5 w-5 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-sm transition-colors hover:bg-black/70"
              title="Turn off camera"
            >
              <CameraOff className="h-2.5 w-2.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}