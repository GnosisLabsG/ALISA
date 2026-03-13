// alisa/src/components/session/WhiteboardModal.tsx
//
// Centered modal-style whiteboard that floats over the fog background.
//
// Default: notes-only mode (no canvas overhead).
// A canvas toggle button in the header lets the user open
// the side-by-side canvas + notes view.

"use client";

import { useState } from "react";
import { Trash2, X, Pencil } from "lucide-react";
import { InteractiveWhiteboard } from "./whiteboard/InteractiveWhiteboard";
import type { CanvasHandle } from "./whiteboard/canvas";
import type { WhiteboardItem } from "@/hooks/useLiveSession.types";
import { cn } from "@/lib/utils";

interface WhiteboardModalProps {
  items: WhiteboardItem[];
  onRemoveItem: (id: string) => void;
  onClear: () => void;
  onClose: () => void;
  onInputChange?: (itemId: string, inputId: string, value: string) => void;
  onEditContent?: (itemId: string, newContent: string) => void;
  onCanvasReady?: (handle: CanvasHandle) => void;
  onDrawingActivity?: (elementCount: number) => void;
}

export function WhiteboardModal({
  items,
  onRemoveItem,
  onClear,
  onClose,
  onInputChange,
  onEditContent,
  onCanvasReady,
  onDrawingActivity,
}: WhiteboardModalProps) {
  const [canvasOpen, setCanvasOpen] = useState(false);

  const title =
    items.length > 0 ? `Whiteboard (${items.length})` : "Whiteboard";

  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center p-2 sm:p-6 md:p-5 pointer-events-none">
      <div
        className={cn(
          "relative flex h-full w-full flex-col",
          "rounded-2xl sm:rounded-3xl border border-white/40 bg-white/95 shadow-2xl backdrop-blur-xl pointer-events-auto",
          "animate-in fade-in duration-300"
        )}
        style={{ overflow: "clip" }}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-200/60 px-4 sm:px-5 py-3 sm:py-3.5 bg-white shrink-0">
          <h2 className="text-sm font-semibold text-zinc-700">{title}</h2>
          <div className="flex items-center gap-1">
            {/* Canvas toggle */}
            <button
              onClick={() => setCanvasOpen((v) => !v)}
              className={cn(
                "rounded-lg p-1.5 transition-colors",
                canvasOpen
                  ? "bg-violet-50 text-violet-600 hover:bg-violet-100"
                  : "text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600"
              )}
              title={canvasOpen ? "Hide canvas" : "Open canvas"}
            >
              <Pencil className="h-4 w-4" />
            </button>

            {items.length > 0 && (
              <button
                onClick={onClear}
                className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-red-50 hover:text-red-500"
                title="Clear all notes"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
            <button
              onClick={onClose}
              className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-600"
              title="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0" style={{ overflow: "clip" }}>
          <InteractiveWhiteboard
            items={items}
            canvasOpen={canvasOpen}
            onRemoveItem={onRemoveItem}
            onInputChange={onInputChange}
            onEditContent={onEditContent}
            onCanvasReady={onCanvasReady}
            onDrawingActivity={onDrawingActivity}
          />
        </div>
      </div>
    </div>
  );
}