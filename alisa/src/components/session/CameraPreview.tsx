// src/components/session/CameraPreview.tsx
//
// Draggable picture-in-picture camera preview with split-view expansion.
//
// Two modes:
//   PIP — small draggable box, can be moved anywhere on screen
//   SPLIT — takes half the viewport (left on desktop, top on mobile)
//
// Features:
//   - Pointer-event-based drag (works on touch + mouse)
//   - Tap vs drag detection (5px threshold)
//   - Viewport clamping on resize/orientation change
//   - Smooth animated transitions between modes
//   - Responsive split: horizontal on sm+, vertical on mobile

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CameraOff, Maximize2, Minimize2 } from "lucide-react";
import { cn } from "@/lib/utils";

type ViewMode = "pip" | "split";

interface CameraPreviewProps {
  stream: MediaStream | null;
  onClose?: () => void;
}

// Default PIP size
const PIP_W = 144;
const PIP_H = 108;
const PIP_W_SM = 176;
const PIP_H_SM = 132;
const DRAG_THRESHOLD = 5;
const EDGE_PAD = 12;

function clampToViewport(
  x: number,
  y: number,
  w: number,
  h: number,
  pad = EDGE_PAD
) {
  return {
    x: Math.max(pad, Math.min(window.innerWidth - w - pad, x)),
    y: Math.max(pad, Math.min(window.innerHeight - h - pad, y)),
  };
}

export function CameraPreview({ stream, onClose }: CameraPreviewProps) {
  const [mode, setMode] = useState<ViewMode>("pip");

  // --- Callback ref: binds stream to <video> whenever the element mounts ---
  // This handles the PIP ↔ split mode switch where the <video> DOM node is
  // destroyed and recreated. A regular useEffect + ref misses this because
  // `stream` doesn't change — only the element does.
  const streamRef = useRef(stream);
  streamRef.current = stream;

  const videoRefCallback = useCallback(
    (video: HTMLVideoElement | null) => {
      if (!video) return;
      if (streamRef.current) {
        video.srcObject = streamRef.current;
        video.play().catch(() => {});
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stream, mode]
  );

  // --- Drag state (PIP only) ---
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const isDragging = useRef(false);
  const didDrag = useRef(false);
  const dragStart = useRef({ px: 0, py: 0, ox: 0, oy: 0 });

  // Set default position on mount (top-right)
  useEffect(() => {
    const w = window.innerWidth >= 640 ? PIP_W_SM : PIP_W;
    setPos({
      x: window.innerWidth - w - EDGE_PAD,
      y: EDGE_PAD + 48, // below any header
    });
  }, []);

  // Clamp on resize / orientation
  useEffect(() => {
    const handle = () => {
      if (mode !== "pip") return;
      setPos((prev) => {
        if (!prev) return prev;
        const w = window.innerWidth >= 640 ? PIP_W_SM : PIP_W;
        const h = window.innerWidth >= 640 ? PIP_H_SM : PIP_H;
        return clampToViewport(prev.x, prev.y, w, h);
      });
    };
    window.addEventListener("resize", handle);
    window.addEventListener("orientationchange", handle);
    return () => {
      window.removeEventListener("resize", handle);
      window.removeEventListener("orientationchange", handle);
    };
  }, [mode]);

  // --- Drag handlers ---
  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (mode !== "pip" || !pos) return;
      isDragging.current = true;
      didDrag.current = false;
      dragStart.current = {
        px: e.clientX,
        py: e.clientY,
        ox: pos.x,
        oy: pos.y,
      };
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    },
    [mode, pos]
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!isDragging.current || mode !== "pip") return;
      const dx = e.clientX - dragStart.current.px;
      const dy = e.clientY - dragStart.current.py;
      if (Math.abs(dx) > DRAG_THRESHOLD || Math.abs(dy) > DRAG_THRESHOLD) {
        didDrag.current = true;
      }
      const w = window.innerWidth >= 640 ? PIP_W_SM : PIP_W;
      const h = window.innerWidth >= 640 ? PIP_H_SM : PIP_H;
      const clamped = clampToViewport(
        dragStart.current.ox + dx,
        dragStart.current.oy + dy,
        w,
        h
      );
      setPos(clamped);
    },
    [mode]
  );

  const onPointerUp = useCallback(() => {
    isDragging.current = false;
  }, []);

  // --- Mode toggles ---
  const expandToSplit = useCallback(() => {
    setMode("split");
  }, []);

  const collapseToPin = useCallback(() => {
    setMode("pip");
    // Reset position to top-right
    const w = window.innerWidth >= 640 ? PIP_W_SM : PIP_W;
    setPos({
      x: window.innerWidth - w - EDGE_PAD,
      y: EDGE_PAD + 48,
    });
  }, []);

  if (!stream) return null;

  // ============================
  // SPLIT MODE
  // ============================
  if (mode === "split") {
    return (
      <div
        className={cn(
          "fixed z-30 bg-black",
          "animate-in fade-in duration-300",
          // Desktop: left half
          "sm:top-0 sm:left-0 sm:w-1/2 sm:h-full",
          // Mobile: top half
          "top-0 left-0 w-full h-[45dvh] sm:h-full"
        )}
      >
        {/* Video fills the split pane */}
        <video
          ref={videoRefCallback}
          autoPlay
          playsInline
          muted
          className="h-full w-full object-cover"
        />

        {/* Top bar overlay */}
        <div className="absolute top-0 inset-x-0 flex items-center justify-between px-3 py-2 bg-gradient-to-b from-black/60 to-transparent">
          {/* LIVE badge */}
          <div className="flex items-center gap-1.5 rounded-lg bg-red-500/90 px-2 py-1 backdrop-blur-sm">
            <div className="h-2 w-2 rounded-full bg-white animate-pulse" />
            <span className="text-[11px] font-bold uppercase text-white">
              Live
            </span>
          </div>

          {/* Action buttons */}
          <div className="flex items-center gap-1.5">
            <button
              onClick={collapseToPin}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-sm transition-colors hover:bg-black/70"
              title="Collapse to pip"
            >
              <Minimize2 className="h-3.5 w-3.5" />
            </button>
            {onClose && (
              <button
                onClick={onClose}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-sm transition-colors hover:bg-black/70"
                title="Turn off camera"
              >
                <CameraOff className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ============================
  // PIP MODE (draggable)
  // ============================
  if (!pos) return null;

  return (
    <div
      className="fixed z-30 touch-none select-none animate-in fade-in zoom-in-90 duration-300"
      style={{ left: pos.x, top: pos.y }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
    >
      <div
        className={cn(
          "relative overflow-hidden rounded-2xl border border-white/40 shadow-xl backdrop-blur-sm",
          "cursor-grab active:cursor-grabbing",
          // Responsive sizing
          "w-[144px] h-[108px] sm:w-[176px] sm:h-[132px]"
        )}
      >
        {/* Live video */}
        <video
          ref={videoRefCallback}
          autoPlay
          playsInline
          muted
          className="h-full w-full object-cover bg-black"
        />

        {/* LIVE badge — top left */}
        <div className="absolute top-1.5 left-1.5 flex items-center gap-1 rounded-md bg-red-500/90 px-1.5 py-0.5 backdrop-blur-sm">
          <div className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
          <span className="text-[9px] font-bold uppercase text-white">
            Live
          </span>
        </div>

        {/* Action buttons — top right */}
        <div className="absolute top-1.5 right-1.5 flex items-center gap-1">
          <button
            onClick={(e) => {
              e.stopPropagation();
              if (!didDrag.current) expandToSplit();
            }}
            className="flex h-5 w-5 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-sm transition-colors hover:bg-black/70"
            title="Expand to split view"
          >
            <Maximize2 className="h-2.5 w-2.5" />
          </button>
          {onClose && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                if (!didDrag.current) onClose();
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