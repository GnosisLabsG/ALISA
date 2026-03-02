// src/components/session/whiteboard/Whiteboard.tsx
//
// Flowing whiteboard that renders content like a notebook page.
// Each AI addition is a "section" that appends naturally —
// no cards, no type badges, just written content.
//
// Supports both new unified markdown items and legacy typed items
// for backward compatibility.

"use client";

import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import type { WhiteboardItem } from "@/hooks/useLiveSession.types";
import { UnifiedMarkdownRenderer } from "./UnifiedMarkdownRenderer";

// Legacy renderers — kept for backward compat with old contentType items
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

// Legacy renderer dispatch — only used for old-format items
function LegacyItemRenderer({ item }: { item: WhiteboardItem }) {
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

function isLegacyItem(item: WhiteboardItem): boolean {
  // Items with the old specific contentTypes get legacy rendering
  const legacyTypes = ["latex", "image", "table", "code", "steps", "text"];
  return legacyTypes.includes(item.contentType) && item.contentType !== "markdown";
}

export function Whiteboard({ items, onRemoveItem }: WhiteboardProps) {
  const bottomRef = useRef<HTMLDivElement>(null);

  // Auto-scroll to latest section
  useEffect(() => {
    if (items.length > 0) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [items.length]);

  if (items.length === 0) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-sm text-zinc-400 italic">
          ALISA will write here when explaining visually
        </p>
      </div>
    );
  }

  return (
    <div className="whiteboard-surface space-y-0">
      {items.map((item, i) => (
        <div key={item.id} className="group relative">
          {/* Subtle section divider (not before first item) */}
          {i > 0 && (
            <div className="my-6 flex items-center gap-4 px-1">
              <div className="h-px flex-1 bg-zinc-200/60 dark:bg-zinc-700/40" />
              <div className="h-1 w-1 rounded-full bg-zinc-300/60 dark:bg-zinc-600/40" />
              <div className="h-px flex-1 bg-zinc-200/60 dark:bg-zinc-700/40" />
            </div>
          )}

          {/* Remove button — appears on hover, top-right of section */}
          {onRemoveItem && (
            <button
              onClick={() => onRemoveItem(item.id)}
              className={cn(
                "absolute -right-2 -top-2 z-10 rounded-full p-1",
                "bg-white shadow-sm border border-zinc-200",
                "text-zinc-300 opacity-0 transition-all",
                "hover:bg-zinc-50 hover:text-zinc-500",
                "group-hover:opacity-100",
                "dark:bg-zinc-800 dark:border-zinc-700 dark:text-zinc-600 dark:hover:bg-zinc-700 dark:hover:text-zinc-400"
              )}
              title="Remove section"
            >
              <X className="h-3 w-3" />
            </button>
          )}

          {/* Content — unified or legacy */}
          <div className="relative">
            {item.contentType === "markdown" || !isLegacyItem(item) ? (
              <UnifiedMarkdownRenderer content={item.content} />
            ) : (
              <LegacyItemRenderer item={item} />
            )}
          </div>
        </div>
      ))}

      {/* Scroll anchor */}
      <div ref={bottomRef} className="h-1" />
    </div>
  );
}