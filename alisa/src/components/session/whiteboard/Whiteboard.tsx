// src/components/session/whiteboard/Whiteboard.tsx

"use client";

import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import type { WhiteboardItem } from "@/hooks/useLiveSession.types";
import { LatexRenderer } from "./LatexRenderer";
import { ImageRenderer } from "./ImageRenderer";
import { TableRenderer } from "./TableRenderer";
import { CodeRenderer } from "./CodeRenderer";
import { StepsRenderer } from "./StepsRenderer";
import { TextRenderer } from "./TextRenderer";
import { cn } from "@/lib/utils";

interface WhiteboardProps {
  items: WhiteboardItem[];
  onRemoveItem?: (id: string) => void;
}

const typeLabels: Record<WhiteboardItem["contentType"], string> = {
  latex: "Math",
  image: "Image",
  table: "Table",
  code: "Code",
  steps: "Steps",
  text: "Text",
};

function WhiteboardItemRenderer({ item }: { item: WhiteboardItem }) {
  switch (item.contentType) {
    case "latex":
      return <LatexRenderer content={item.content} title={item.title} />;
    case "image":
      return <ImageRenderer content={item.content} title={item.title} />;
    case "table":
      return <TableRenderer content={item.content} title={item.title} />;
    case "code":
      return <CodeRenderer content={item.content} title={item.title} />;
    case "steps":
      return <StepsRenderer content={item.content} title={item.title} />;
    case "text":
      return <TextRenderer content={item.content} title={item.title} />;
    default:
      return <p className="text-sm text-zinc-500">{item.content}</p>;
  }
}

export function Whiteboard({ items, onRemoveItem }: WhiteboardProps) {
  const bottomRef = useRef<HTMLDivElement>(null);

  // Auto-scroll to latest item when new content is added
  useEffect(() => {
    if (items.length > 0) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [items.length]);

  if (items.length === 0) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-zinc-400">
        ALISA will show content here when explaining visually
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {items.map((item, i) => (
        <div key={item.id}>
          {/* Item card */}
          <div className="group relative rounded-xl border border-zinc-100 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900/50">
            {/* Type badge + remove button */}
            <div className="mb-3 flex items-center justify-between">
              <span
                className={cn(
                  "inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider",
                  "bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400"
                )}
              >
                {typeLabels[item.contentType]}
              </span>
              {onRemoveItem && (
                <button
                  onClick={() => onRemoveItem(item.id)}
                  className="rounded-md p-1 text-zinc-300 opacity-0 transition-all hover:bg-zinc-100 hover:text-zinc-500 group-hover:opacity-100 dark:text-zinc-600 dark:hover:bg-zinc-800 dark:hover:text-zinc-400"
                  title="Remove item"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {/* Content */}
            <WhiteboardItemRenderer item={item} />
          </div>

          {/* Separator between items (not after last) */}
          {i < items.length - 1 && (
            <div className="my-4 flex items-center gap-3 px-2">
              <div className="h-px flex-1 bg-zinc-100 dark:bg-zinc-800" />
              <div className="h-1 w-1 rounded-full bg-zinc-200 dark:bg-zinc-700" />
              <div className="h-px flex-1 bg-zinc-100 dark:bg-zinc-800" />
            </div>
          )}
        </div>
      ))}

      {/* Scroll anchor */}
      <div ref={bottomRef} />
    </div>
  );
}