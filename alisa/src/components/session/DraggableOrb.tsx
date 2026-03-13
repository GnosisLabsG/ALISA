// alisa/src/components/session/DraggableOrb.tsx
//
// Minimal draggable orb that floats over the whiteboard.
// Tap to reveal radial action buttons; tap again or pick an action to dismiss.
// No card, no container — just the orb and its expanding menu.
// Responsive: clamps position on resize/orientation change.

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PhoneOff, Upload, X, Camera, CameraOff } from "lucide-react";
import { VoiceOrb } from "./VoiceOrb";
import { cn } from "@/lib/utils";
import type { AISpeakingState } from "@/hooks/useLiveSession.types";

interface DraggableOrbProps {
  aiState: AISpeakingState;
  micLevel: number;
  onEnd: () => void;
  onCloseWhiteboard: () => void;
  showUploadButton?: boolean;
  uploadDisabled?: boolean;
  onFileSelected?: (file: File) => void;
  onDismissUpload?: () => void;
  /** Whether the live camera is currently active */
  cameraActive?: boolean;
  /** Toggle camera on/off */
  onToggleCamera?: () => void;
}

// Radial placement: angle in degrees, distance from center
interface RadialAction {
  key: string;
  angle: number;
  icon: React.ReactNode;
  className: string;
  title: string;
  onClick?: () => void;
  isUpload?: boolean;
}

const RADIAL_DISTANCE = 72;

function getTransform(angle: number, distance: number, open: boolean) {
  if (!open) return "translate(0px, 0px) scale(0)";
  const rad = (angle * Math.PI) / 180;
  const x = Math.cos(rad) * distance;
  const y = Math.sin(rad) * distance;
  return `translate(${x}px, ${y}px) scale(1)`;
}

/** Clamp a point within viewport bounds with padding */
function clampToViewport(x: number, y: number, pad = 40) {
  return {
    x: Math.max(pad, Math.min(window.innerWidth - pad, x)),
    y: Math.max(pad, Math.min(window.innerHeight - pad, y)),
  };
}

export function DraggableOrb({
  aiState,
  micLevel,
  onEnd,
  onCloseWhiteboard,
  showUploadButton,
  uploadDisabled,
  onFileSelected,
  onDismissUpload,
  cameraActive,
  onToggleCamera,
}: DraggableOrbProps) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const isDragging = useRef(false);
  const didDrag = useRef(false);
  const dragStart = useRef({ pointerX: 0, pointerY: 0, origX: 0, origY: 0 });

  // Default position: bottom-right
  useEffect(() => {
    setPos({
      x: window.innerWidth - 120,
      y: window.innerHeight - 120,
    });
  }, []);

  // Clamp position when viewport resizes or orientation changes
  useEffect(() => {
    const handleResize = () => {
      setPos((prev) => {
        if (!prev) return prev;
        return clampToViewport(prev.x, prev.y);
      });
    };

    window.addEventListener("resize", handleResize);
    window.addEventListener("orientationchange", handleResize);
    return () => {
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("orientationchange", handleResize);
    };
  }, []);

  // Auto-open menu when upload button appears
  useEffect(() => {
    if (showUploadButton) {
      setMenuOpen(true);
    }
  }, [showUploadButton]);

  // --- Drag handlers ---
  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (!pos) return;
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

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    if (!isDragging.current) return;
    const dx = e.clientX - dragStart.current.pointerX;
    const dy = e.clientY - dragStart.current.pointerY;
    // Only count as drag if moved more than 5px
    if (Math.abs(dx) > 5 || Math.abs(dy) > 5) {
      didDrag.current = true;
    }
    const clamped = clampToViewport(
      dragStart.current.origX + dx,
      dragStart.current.origY + dy
    );
    setPos(clamped);
  }, []);

  const onPointerUp = useCallback(() => {
    isDragging.current = false;
    // Only toggle menu if it was a tap (no drag)
    if (!didDrag.current) {
      setMenuOpen((v) => !v);
    }
    didDrag.current = false;
  }, []);

  // Close menu when an action is taken
  const withClose = useCallback((fn: () => void) => {
    return () => {
      setMenuOpen(false);
      fn();
    };
  }, []);

  if (!pos) return null;

  // Build radial actions dynamically
  const actions: RadialAction[] = [];

  const baseActions: {
    key: string;
    icon: React.ReactNode;
    className: string;
    title: string;
    onClick?: () => void;
    isUpload?: boolean;
  }[] = [
    {
      key: "close-wb",
      icon: <X className="h-4 w-4" />,
      className: "border border-white/40 bg-white/70 text-zinc-600 hover:bg-white/90 backdrop-blur-sm",
      title: "Close whiteboard",
      onClick: withClose(onCloseWhiteboard),
    },
    {
      key: "end",
      icon: <PhoneOff className="h-4 w-4" />,
      className: "bg-red-500 text-white hover:bg-red-600",
      title: "End session",
      onClick: withClose(onEnd),
    },
  ];

  // Camera toggle button
  if (onToggleCamera) {
    baseActions.push({
      key: "camera",
      icon: cameraActive ? <CameraOff className="h-4 w-4" /> : <Camera className="h-4 w-4" />,
      className: cn(
        cameraActive
          ? "bg-violet-500 text-white hover:bg-violet-600"
          : "border border-white/40 bg-white/70 text-zinc-600 hover:bg-white/90 backdrop-blur-sm"
      ),
      title: cameraActive ? "Turn off camera" : "Turn on camera",
      onClick: () => {
        onToggleCamera();
        setMenuOpen(false);
      },
    });
  }

  if (showUploadButton) {
    baseActions.push({
      key: "upload",
      icon: <Upload className="h-4 w-4" />,
      className: cn(
        "bg-blue-500 text-white hover:bg-blue-600",
        uploadDisabled && "opacity-50 pointer-events-none"
      ),
      title: "Upload document",
      onClick: undefined, // handled by file input
    });
  }

  // Arc below the orb: 0°=right, 90°=down, 180°=left
  // Spread from 30° to 150° so buttons fan out beneath
  const count = baseActions.length;
  const arcStart = 40;
  const arcEnd = 140;
  const step = count > 1 ? (arcEnd - arcStart) / (count - 1) : 0;

  baseActions.forEach((action, i) => {
    actions.push({
      ...action,
      angle: count === 1 ? 90 : arcStart + step * i,
      isUpload: action.key === "upload",
    });
  });

  return (
    <div
      className="fixed z-30 animate-in fade-in zoom-in-75 duration-300"
      style={{
        left: pos.x,
        top: pos.y,
        transform: "translate(-50%, -50%)",
      }}
    >
      {/* Radial action buttons */}
      {actions.map((action, i) => (
        <div
          key={action.key}
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
          style={{
            transform: `translate(0%, 50%) ${getTransform(action.angle, RADIAL_DISTANCE, menuOpen)}`,
            transition: `transform 0.25s cubic-bezier(0.34, 1.56, 0.64, 1) ${menuOpen ? i * 50 : 0}ms, opacity 0.2s ease ${menuOpen ? i * 50 : 0}ms`,
            opacity: menuOpen ? 1 : 0,
            pointerEvents: menuOpen ? "auto" : "none",
          }}
        >
          {action.isUpload ? (
            <label
              className={cn(
                "flex h-11 w-11 cursor-pointer items-center justify-center rounded-full shadow-lg transition-all active:scale-90",
                action.className
              )}
              title={action.title}
              onClick={(e) => e.stopPropagation()}
            >
              {action.icon}
              <input
                type="file"
                className="hidden"
                accept=".pdf,.docx,.txt,.md"
                disabled={uploadDisabled}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f && onFileSelected) {
                    onFileSelected(f);
                    onDismissUpload?.();
                  }
                  e.target.value = "";
                  setMenuOpen(false);
                }}
              />
            </label>
          ) : (
            <button
              onClick={(e) => {
                e.stopPropagation();
                action.onClick?.();
              }}
              className={cn(
                "flex h-11 w-11 items-center justify-center rounded-full shadow-lg transition-all active:scale-90",
                action.className
              )}
              title={action.title}
            >
              {action.icon}
            </button>
          )}
        </div>
      ))}

      {/* The orb itself — draggable + tappable */}
      <div
        className="relative cursor-grab touch-none select-none active:cursor-grabbing"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
      >
        <VoiceOrb aiState={aiState} micLevel={micLevel} compact />
      </div>

      {/* Backdrop to close menu when tapping outside */}
      {menuOpen && (
        <div
          className="fixed inset-0 -z-10"
          onClick={() => setMenuOpen(false)}
        />
      )}
    </div>
  );
}