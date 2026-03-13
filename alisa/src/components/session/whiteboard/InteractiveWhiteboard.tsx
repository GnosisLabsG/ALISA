// src/components/session/whiteboard/InteractiveWhiteboard.tsx
//
// Combined interactive whiteboard: optional Excalidraw canvas + AI notes panel.
//
// Default mode: notes-only (full width, no canvas overhead).
// When canvasOpen is true: side-by-side canvas + notes (desktop)
// or tab-based canvas/notes (mobile).
//
// Scroll isolation fix:
//   The Whiteboard component calls scrollIntoView() when AI adds content.
//   By default, scrollIntoView scrolls ALL ancestor scrollable containers
//   (including overflow-hidden ones). Fix: overflow-clip on all intermediate
//   containers so scrollIntoView stops at the notes scroll container.

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Pencil,
  StickyNote,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { ExcalidrawCanvas } from "./canvas";
import type { CanvasHandle } from "./canvas";
import { Whiteboard } from "./Whiteboard";
import type { WhiteboardItem } from "@/hooks/useLiveSession.types";
import { cn } from "@/lib/utils";

// -----------------------------------------------
// Types
// -----------------------------------------------

export interface InteractiveWhiteboardProps {
  items: WhiteboardItem[];
  /** When true, show canvas + notes side by side. Default: notes only. */
  canvasOpen?: boolean;
  onRemoveItem?: (id: string) => void;
  onInputChange?: (itemId: string, inputId: string, value: string) => void;
  onEditContent?: (itemId: string, newContent: string) => void;
  onCanvasReady?: (handle: CanvasHandle) => void;
  onCanvasChange?: (elements: readonly unknown[]) => void;
  onDrawingActivity?: (elementCount: number) => void;
}

type MobileTab = "canvas" | "notes";

// -----------------------------------------------
// Component
// -----------------------------------------------

export function InteractiveWhiteboard({
  items,
  canvasOpen = false,
  onRemoveItem,
  onInputChange,
  onEditContent,
  onCanvasReady,
  onCanvasChange,
  onDrawingActivity,
}: InteractiveWhiteboardProps) {
  const [notesPanelOpen, setNotesPanelOpen] = useState(true);
  const [mobileTab, setMobileTab] = useState<MobileTab>("canvas");

  // Track item IDs that have been rendered at least once.
  // When the Whiteboard remounts (e.g. canvas toggle), these IDs
  // skip the typing animation so content doesn't re-animate.
  const seenItemIds = useRef<Set<string>>(new Set());
  useEffect(() => {
    for (const item of items) {
      seenItemIds.current.add(item.id);
    }
  }, [items]);

  const canvasRef = useRef<CanvasHandle | null>(null);

  // Reset mobile tab when canvas closes so next open starts on Draw
  useEffect(() => {
    if (!canvasOpen) {
      setMobileTab("canvas");
    }
  }, [canvasOpen]);

  const handleCanvasReady = useCallback(
    (handle: CanvasHandle) => {
      canvasRef.current = handle;
      onCanvasReady?.(handle);
    },
    [onCanvasReady]
  );

  const handleCanvasChange = useCallback(
    (elements: readonly unknown[]) => {
      onCanvasChange?.(elements);
      const count = (elements as { isDeleted?: boolean }[]).filter(
        (el) => !el.isDeleted
      ).length;
      onDrawingActivity?.(count);
    },
    [onCanvasChange, onDrawingActivity]
  );

  // Refresh Excalidraw offsets when notes panel toggles
  const refreshCanvas = useCallback(() => {
    setTimeout(() => canvasRef.current?.refresh(), 350);
  }, []);

  const toggleNotesPanel = useCallback(() => {
    setNotesPanelOpen((v) => !v);
    refreshCanvas();
  }, [refreshCanvas]);

  const switchToCanvasTab = useCallback(() => {
    setMobileTab("canvas");
    setTimeout(() => canvasRef.current?.refresh(), 100);
  }, []);

  const hasNotes = items.length > 0;

  // ==========================================================
  // NOTES-ONLY MODE (canvasOpen = false, default)
  // ==========================================================
  if (!canvasOpen) {
    return (
      <div className="flex h-full w-full flex-col" style={{ overflow: "clip" }}>
        <div
          className="flex-1 min-h-0 overflow-y-auto p-4"
          style={{ overscrollBehaviorY: "contain" }}
        >
          {hasNotes ? (
            <Whiteboard
              items={items}
              preSeenIds={seenItemIds.current}
              onRemoveItem={onRemoveItem}
              onInputChange={onInputChange}
              onEditContent={onEditContent}
            />
          ) : (
            <EmptyNotesOnly />
          )}
        </div>
      </div>
    );
  }

  // ==========================================================
  // CANVAS + NOTES MODE (canvasOpen = true)
  // ==========================================================
  return (
    <div className="flex h-full w-full flex-col" style={{ overflow: "clip" }}>

      {/* ====== MOBILE: Tab bar (below sm) ====== */}
      <div className="flex sm:hidden border-b border-zinc-100 dark:border-zinc-800 bg-white dark:bg-zinc-900 shrink-0">
        <button
          onClick={switchToCanvasTab}
          className={cn(
            "flex flex-1 items-center justify-center gap-1.5 py-2.5 text-xs font-medium transition-colors",
            mobileTab === "canvas"
              ? "text-violet-600 border-b-2 border-violet-500"
              : "text-zinc-400"
          )}
        >
          <Pencil className="h-3.5 w-3.5" />
          Draw
        </button>
        <button
          onClick={() => setMobileTab("notes")}
          className={cn(
            "flex flex-1 items-center justify-center gap-1.5 py-2.5 text-xs font-medium transition-colors relative",
            mobileTab === "notes"
              ? "text-violet-600 border-b-2 border-violet-500"
              : "text-zinc-400"
          )}
        >
          <StickyNote className="h-3.5 w-3.5" />
          AI Notes
          {hasNotes && mobileTab !== "notes" && (
            <span className="absolute top-1.5 right-[calc(50%-30px)] flex h-4 min-w-4 items-center justify-center rounded-full bg-violet-500 px-1 text-[9px] font-bold text-white">
              {items.length}
            </span>
          )}
        </button>
      </div>

      {/* ====== MOBILE: Views ====== */}
      <div className="relative flex-1 sm:hidden" style={{ overflow: "clip" }}>
        {/* Canvas view */}
        <div
          className={cn(
            "absolute inset-0",
            mobileTab !== "canvas" && "invisible pointer-events-none"
          )}
        >
          <ExcalidrawCanvas
            onReady={handleCanvasReady}
            onChange={handleCanvasChange}
          />
        </div>

        {/* Notes view */}
        <div
          className={cn(
            "absolute inset-0 bg-white dark:bg-zinc-900",
            mobileTab !== "notes" && "hidden"
          )}
        >
          <div
            className="h-full overflow-y-auto p-4"
            style={{ overscrollBehaviorY: "contain" }}
          >
            {hasNotes ? (
              <Whiteboard
                items={items}
                preSeenIds={seenItemIds.current}
                onRemoveItem={onRemoveItem}
                onInputChange={onInputChange}
                onEditContent={onEditContent}
              />
            ) : (
              <EmptyNotesWithCanvas />
            )}
          </div>
        </div>
      </div>

      {/* ====== DESKTOP: Side-by-side layout (sm+) ====== */}
      <div
        className="hidden sm:flex flex-1 min-h-0"
        style={{ overflow: "clip" }}
      >
        {/* Canvas area */}
        <div className="relative flex-1 min-w-0 min-h-0">
          <ExcalidrawCanvas
            onReady={handleCanvasReady}
            onChange={handleCanvasChange}
          />
        </div>

        {/* Notes panel toggle strip */}
        <div className="flex flex-col items-center justify-center border-l border-zinc-100 dark:border-zinc-800 bg-white dark:bg-zinc-900 w-8 shrink-0">
          <button
            onClick={toggleNotesPanel}
            className={cn(
              "flex h-20 w-full items-center justify-center text-zinc-400 transition-colors hover:text-zinc-600 hover:bg-zinc-50 dark:hover:bg-zinc-800",
              notesPanelOpen && "text-violet-500"
            )}
            title={notesPanelOpen ? "Hide AI notes" : "Show AI notes"}
          >
            <div className="flex flex-col items-center gap-1">
              {notesPanelOpen ? (
                <ChevronRight className="h-3.5 w-3.5" />
              ) : (
                <ChevronLeft className="h-3.5 w-3.5" />
              )}
              <span
                className="text-[9px] font-medium uppercase tracking-wider"
                style={{ writingMode: "vertical-rl" }}
              >
                Notes
              </span>
              {hasNotes && !notesPanelOpen && (
                <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-violet-500 px-1 text-[9px] font-bold text-white">
                  {items.length}
                </span>
              )}
            </div>
          </button>
        </div>

        {/* Notes panel */}
        <div
          className={cn(
            "flex flex-col border-l border-zinc-100 dark:border-zinc-800 bg-white dark:bg-zinc-900 transition-all duration-300 shrink-0",
            notesPanelOpen ? "w-[320px]" : "w-0"
          )}
          style={{ overflow: "clip" }}
        >
          {/* Panel header */}
          <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-2.5 dark:border-zinc-800 shrink-0">
            <div className="flex items-center gap-2">
              <StickyNote className="h-3.5 w-3.5 text-violet-500" />
              <h3 className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                AI Notes
              </h3>
              {hasNotes && (
                <span className="rounded-full bg-violet-100 px-1.5 py-0.5 text-[10px] font-bold text-violet-600 dark:bg-violet-500/20 dark:text-violet-400">
                  {items.length}
                </span>
              )}
            </div>
          </div>

          {/* Panel body */}
          <div
            className="flex-1 min-h-0 overflow-y-auto p-4"
            style={{ overscrollBehaviorY: "contain" }}
          >
            {hasNotes ? (
              <Whiteboard
                items={items}
                preSeenIds={seenItemIds.current}
                onRemoveItem={onRemoveItem}
                onInputChange={onInputChange}
                onEditContent={onEditContent}
              />
            ) : (
              <EmptyNotesWithCanvas />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// -----------------------------------------------
// Empty states
// -----------------------------------------------

/** Empty state for notes-only mode (no canvas). */
function EmptyNotesOnly() {
  return (
    <div className="flex h-full items-center justify-center">
      <div className="flex flex-col items-center gap-2 text-center px-6">
        <StickyNote className="h-8 w-8 text-zinc-200 dark:text-zinc-700" />
        <p className="text-sm text-zinc-400 dark:text-zinc-500 italic">
          ALISA&apos;s notes will appear here
        </p>
        <p className="text-xs text-zinc-300 dark:text-zinc-600">
          Ask a question and she&apos;ll explain visually
        </p>
      </div>
    </div>
  );
}

/** Empty state when canvas is open (side-by-side mode). */
function EmptyNotesWithCanvas() {
  return (
    <div className="flex h-full items-center justify-center">
      <div className="flex flex-col items-center gap-2 text-center px-6">
        <StickyNote className="h-8 w-8 text-zinc-200 dark:text-zinc-700" />
        <p className="text-sm text-zinc-400 dark:text-zinc-500 italic">
          ALISA&apos;s notes will appear here
        </p>
        <p className="text-xs text-zinc-300 dark:text-zinc-600">
          Draw freely on the canvas while she explains
        </p>
      </div>
    </div>
  );
}