// src/components/session/CapabilitiesRing.tsx
//
// Radial showcase of ALISA's capabilities, positioned around the VoiceOrb.
//
// Receives the orb's center coordinates from page.tsx and renders
// capability pills radiating from that exact point using fixed positioning.
//
// Tapping a pill opens an info card with a description + optional action.
// Tapping the backdrop dismisses the entire ring.
// Does NOT auto-dismiss when AI speaks — only explicit user action.

"use client";

import { useCallback, useEffect, useState } from "react";
import {
  PenTool,
  Search,
  Paperclip,
  Camera,
  ClipboardCheck,
  Workflow,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";

// -----------------------------------------------
// Types
// -----------------------------------------------

interface CapabilitiesRingProps {
  /** Center point of the VoiceOrb in viewport coordinates */
  orbCenter: { x: number; y: number };
  onDismiss: () => void;
  onOpenWhiteboard: () => void;
  onToggleCamera: () => void;
}

interface Capability {
  key: string;
  label: string;
  description: string;
  icon: React.ElementType;
  color: string;
  /** Angle in degrees: -90°=top, 0°=right, 90°=bottom, 180°=left */
  angle: number;
  /** Optional action button label */
  actionLabel?: string;
  /** Optional action callback */
  action?: () => void;
}

// -----------------------------------------------
// Config
// -----------------------------------------------

const RING_DISTANCE_MOBILE = 150;
const RING_DISTANCE_DESKTOP = 195;
const SM_BREAKPOINT = 640;

// -----------------------------------------------
// Helpers
// -----------------------------------------------

function getOffset(angleDeg: number, distance: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: Math.cos(rad) * distance,
    y: Math.sin(rad) * distance,
  };
}

// -----------------------------------------------
// Component
// -----------------------------------------------

export function CapabilitiesRing({
  orbCenter,
  onDismiss,
  onOpenWhiteboard,
  onToggleCamera,
}: CapabilitiesRingProps) {
  const [mounted, setMounted] = useState(false);
  const [distance, setDistance] = useState(RING_DISTANCE_DESKTOP);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  // Responsive ring radius
  useEffect(() => {
    const update = () => {
      setDistance(
        window.innerWidth < SM_BREAKPOINT
          ? RING_DISTANCE_MOBILE
          : RING_DISTANCE_DESKTOP
      );
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  // Staggered entrance animation
  useEffect(() => {
    const raf = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  const handlePillClick = useCallback((key: string) => {
    setSelectedKey((prev) => (prev === key ? null : key));
  }, []);

  const handleAction = useCallback(
    (action?: () => void) => {
      onDismiss();
      // Small delay so dismiss animation starts before action
      setTimeout(() => action?.(), 50);
    },
    [onDismiss]
  );

  // --- Capability definitions ---
  const capabilities: Capability[] = [
    {
      key: "whiteboard",
      label: "Whiteboard",
      description:
        "Visual explanations with math equations, code blocks, diagrams, and rich notes — all rendered live on an interactive canvas while I talk.",
      icon: PenTool,
      color: "#7c3aed",
      angle: -90,
      actionLabel: "Open Whiteboard",
      action: onOpenWhiteboard,
    },
    {
      key: "search",
      label: "Knowledge Search",
      description:
        "Upload your study materials and I'll search through them to give you accurate, grounded answers based on your own content.",
      icon: Search,
      color: "#3b82f6",
      angle: -30,
    },
    {
      key: "attach",
      label: "Files & Images",
      description:
        "Share documents, photos, screenshots, or handwritten notes with me — I'll analyze them instantly and help you understand.",
      icon: Paperclip,
      color: "#f43f5e",
      angle: 30,
    },
    {
      key: "camera",
      label: "Live Camera",
      description:
        "Turn on your camera and show me what you're working on in real-time — textbooks, homework, physical diagrams, anything.",
      icon: Camera,
      color: "#10b981",
      angle: 90,
      actionLabel: "Start Camera",
      action: onToggleCamera,
    },
    {
      key: "exercises",
      label: "Exercises",
      description:
        "I create interactive fill-in exercises on the whiteboard, check your answers, and give you personalized feedback.",
      icon: ClipboardCheck,
      color: "#f59e0b",
      angle: 150,
    },
    {
      key: "diagrams",
      label: "Diagrams",
      description:
        "I draw flowcharts, mind maps, sequence diagrams, timelines, and more to help visualize complex concepts.",
      icon: Workflow,
      color: "#06b6d4",
      angle: 210,
    },
  ];

  const selectedCap = capabilities.find((c) => c.key === selectedKey) || null;

  return (
    <>
      {/* ---- Fixed backdrop ---- */}
      <div
        className="fixed inset-0 z-20 transition-opacity duration-300"
        style={{ opacity: mounted ? 1 : 0 }}
        onClick={onDismiss}
      />

      {/* ---- Ring center point (fixed at orb center) ---- */}
      <div
        className="fixed z-20 pointer-events-none"
        style={{ left: orbCenter.x, top: orbCenter.y }}
      >
        {/* ---- Radial pills ---- */}
        {capabilities.map((cap, i) => {
          const { x, y } = getOffset(cap.angle, distance);
          const Icon = cap.icon;
          const isSelected = selectedKey === cap.key;

          return (
            <button
              key={cap.key}
              onClick={(e) => {
                e.stopPropagation();
                handlePillClick(cap.key);
              }}
              className={cn(
                "absolute pointer-events-auto flex items-center gap-1.5 sm:gap-2 rounded-full cursor-pointer",
                "border bg-white/80 backdrop-blur-sm",
                "pl-1.5 pr-2.5 py-1.5 sm:pl-2 sm:pr-3.5 sm:py-2",
                "shadow-lg",
                "transition-all duration-[400ms] ease-out",
                "hover:shadow-xl hover:bg-white/95",
                "active:scale-95",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50",
                isSelected
                  ? "border-white/80 scale-110 shadow-xl bg-white/95 ring-2"
                  : "border-white/50",
                selectedKey && !isSelected && "opacity-50 scale-95"
              )}
              style={{
                left: 0,
                top: 0,
                transform: mounted
                  ? `translate(calc(-50% + ${x}px), calc(-50% + ${y}px)) scale(${isSelected ? 1.1 : 1})`
                  : "translate(-50%, -50%) scale(0)",
                opacity: mounted
                  ? selectedKey && !isSelected
                    ? 0.5
                    : 1
                  : 0,
                transitionDelay: mounted
                  ? selectedKey
                    ? "0ms"
                    : `${i * 70}ms`
                  : "0ms",
                // Ring color when selected
                ...(isSelected
                  ? { ringColor: cap.color, borderColor: cap.color }
                  : {}),
              }}
            >
              {/* Colored icon circle */}
              <div
                className="flex h-7 w-7 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-full transition-transform duration-300"
                style={{ backgroundColor: cap.color }}
              >
                <Icon className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-white" />
              </div>

              {/* Label */}
              <span className="text-[11px] sm:text-xs font-semibold text-zinc-700 whitespace-nowrap">
                {cap.label}
              </span>
            </button>
          );
        })}

        {/* ---- Info card (shown when a capability is selected) ---- */}
        {selectedCap && (
          <div
            className="absolute pointer-events-auto animate-in fade-in zoom-in-95 duration-200"
            style={{
              left: 0,
              top: 0,
              transform: "translate(-50%, -50%)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-[260px] sm:w-[300px] rounded-2xl border border-white/60 bg-white/90 p-4 sm:p-5 shadow-2xl backdrop-blur-xl">
              {/* Close button */}
              <button
                onClick={() => setSelectedKey(null)}
                className="absolute top-2.5 right-2.5 rounded-full p-1 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-600"
              >
                <X className="h-3.5 w-3.5" />
              </button>

              {/* Icon + title */}
              <div className="flex items-center gap-2.5 mb-3">
                <div
                  className="flex h-9 w-9 sm:h-10 sm:w-10 shrink-0 items-center justify-center rounded-xl"
                  style={{ backgroundColor: selectedCap.color }}
                >
                  <selectedCap.icon className="h-4.5 w-4.5 sm:h-5 sm:w-5 text-white" />
                </div>
                <h3 className="text-sm sm:text-base font-semibold text-zinc-800">
                  {selectedCap.label}
                </h3>
              </div>

              {/* Description */}
              <p className="text-xs sm:text-[13px] leading-relaxed text-zinc-600 mb-3">
                {selectedCap.description}
              </p>

              {/* Action button (optional) */}
              {selectedCap.actionLabel && selectedCap.action && (
                <button
                  onClick={() => handleAction(selectedCap.action)}
                  className="w-full rounded-xl py-2 sm:py-2.5 text-xs sm:text-sm font-medium text-white transition-all hover:opacity-90 active:scale-[0.98]"
                  style={{ backgroundColor: selectedCap.color }}
                >
                  {selectedCap.actionLabel}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </>
  );
}