// alisa/src/components/session/WhiteboardModal.tsx
//
// Centered modal-style whiteboard that floats over the fog background.
//
// Scroll fix:
//   All intermediate containers use overflow:clip instead of overflow:hidden.
//   overflow:hidden still allows programmatic scrolling (scrollIntoView can
//   scroll an overflow:hidden element). overflow:clip does NOT — it blocks
//   both visual overflow AND programmatic scroll.
//   This prevents the Whiteboard's scrollIntoView from bubbling up and
//   shifting the entire modal.

"use client";

import { Trash2, X } from "lucide-react";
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
  const title =
    items.length > 0 ? `Whiteboard (${items.length})` : "Whiteboard";

  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center p-2 sm:p-6 md:p-5 pointer-events-none">
      {/*
       * Modal box:
       * - NO zoom/scale transforms (breaks Excalidraw mouse offset)
       * - overflow:clip (NOT overflow:hidden) on the modal shell so
       *   scrollIntoView from deep inside the Whiteboard component
       *   cannot scroll this container
       */}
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

        {/*
         * Body — overflow:clip here too.
         * The ONLY scrollable element in the entire tree is the
         * notes panel's overflow-y-auto div inside InteractiveWhiteboard.
         */}
        <div className="flex-1 min-h-0" style={{ overflow: "clip" }}>
          <InteractiveWhiteboard
            items={items}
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