// alisa/src/components/session/WhiteboardModal.tsx
//
// Centered modal-style whiteboard that floats over the fog background.
// Semi-transparent with backdrop blur so the fog peeks through at the edges.
// Responsive: near full-screen on mobile, padded on desktop.

"use client";

import { Trash2, X } from "lucide-react";
import { Whiteboard } from "./whiteboard";
import type { WhiteboardItem } from "@/hooks/useLiveSession.types";
import { cn } from "@/lib/utils";

interface WhiteboardModalProps {
  items: WhiteboardItem[];
  onRemoveItem: (id: string) => void;
  onClear: () => void;
  onClose: () => void;
  onInputChange?: (itemId: string, inputId: string, value: string) => void;
  onEditContent?: (itemId: string, newContent: string) => void;
}

export function WhiteboardModal({
  items,
  onRemoveItem,
  onClear,
  onClose,
  onInputChange,
  onEditContent,
}: WhiteboardModalProps) {
  const title =
    items.length > 0 ? `Whiteboard (${items.length})` : "Whiteboard";

  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center p-2 sm:p-6 md:p-10 pointer-events-none">
      {/* Non-interactive backdrop — fog shows through */}

      {/* Modal box */}
      <div
        className={cn(
          "relative flex h-full w-full flex-col overflow-hidden",
          "rounded-2xl sm:rounded-3xl border border-white/40 bg-white/85 shadow-2xl backdrop-blur-xl pointer-events-auto",
          "animate-in fade-in zoom-in-95 duration-300"
        )}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-200/60 px-4 sm:px-5 py-3 sm:py-3.5 bg-white">
          <h2 className="text-sm font-semibold text-zinc-700">{title}</h2>
          <div className="flex items-center gap-1">
            {items.length > 0 && (
              <button
                onClick={onClear}
                className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-red-50 hover:text-red-500"
                title="Clear all"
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
        <div className="flex-1 overflow-auto p-4 sm:p-6 bg-white">
          <Whiteboard
            items={items}
            onRemoveItem={onRemoveItem}
            onInputChange={onInputChange}
            onEditContent={onEditContent}
          />
        </div>
      </div>
    </div>
  );
}