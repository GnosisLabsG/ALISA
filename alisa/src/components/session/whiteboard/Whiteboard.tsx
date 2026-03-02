// src/components/session/whiteboard/Whiteboard.tsx
//
// Flowing whiteboard that renders content like a notebook page.
// Each AI addition is a "section" that appends naturally —
// no cards, no type badges, just written content.
//
// The newest item streams in with a typing animation.
// Previous items are rendered statically.
//
// Supports both new unified markdown items and legacy typed items
// for backward compatibility.

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import type { WhiteboardItem } from "@/hooks/useLiveSession.types";
import { useTypingAnimation } from "@/hooks/useTypingAnimation";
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

function isUnifiedItem(item: WhiteboardItem): boolean {
  return item.contentType === "markdown";
}

// -----------------------------------------------
// Streaming section — applies typing animation
// to a single whiteboard item
// -----------------------------------------------

function StreamingSection({
  item,
  onComplete,
  scrollAnchorRef,
}: {
  item: WhiteboardItem;
  onComplete: () => void;
  scrollAnchorRef: React.RefObject<HTMLDivElement | null>;
}) {
  const { displayed, isAnimating } = useTypingAnimation(item.content, {
    speed: 6,
    enabled: true,
  });

  const completedRef = useRef(false);

  useEffect(() => {
    if (!isAnimating && !completedRef.current) {
      completedRef.current = true;
      onComplete();
    }
  }, [isAnimating, onComplete]);

  // Auto-scroll as content streams in
  const prevLenRef = useRef(0);
  useEffect(() => {
    if (displayed.length > prevLenRef.current && isAnimating) {
      // Scroll every ~200 chars to avoid excessive calls
      if (displayed.length - prevLenRef.current > 200 || !isAnimating) {
        scrollAnchorRef.current?.scrollIntoView({ behavior: "smooth" });
        prevLenRef.current = displayed.length;
      }
    }
  }, [displayed.length, isAnimating, scrollAnchorRef]);

  return (
    <UnifiedMarkdownRenderer content={displayed} showCursor={isAnimating} />
  );
}

// -----------------------------------------------
// Static section — renders fully, no animation
// -----------------------------------------------

function StaticSection({ item }: { item: WhiteboardItem }) {
  if (isUnifiedItem(item)) {
    return <UnifiedMarkdownRenderer content={item.content} />;
  }
  return <LegacyItemRenderer item={item} />;
}

// -----------------------------------------------
// Main Whiteboard
// -----------------------------------------------

export function Whiteboard({ items, onRemoveItem }: WhiteboardProps) {
  const bottomRef = useRef<HTMLDivElement>(null);

  // Track which item IDs have completed their animation.
  // Items in this set render statically.
  const [completedIds, setCompletedIds] = useState<Set<string>>(new Set());
  const completedIdsRef = useRef(completedIds);

  useEffect(() => {
    completedIdsRef.current = completedIds;
  }, [completedIds]);

  // When items change, mark any removed items as no longer tracked
  // and keep completed set clean
  useEffect(() => {
    const currentIds = new Set(items.map((i) => i.id));
    setCompletedIds((prev) => {
      const next = new Set<string>();
      for (const id of prev) {
        if (currentIds.has(id)) next.add(id);
      }
      return next;
    });
  }, [items]);

  // Auto-scroll to latest section
  useEffect(() => {
    if (items.length > 0) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [items.length]);

  const handleAnimationComplete = useCallback((id: string) => {
    setCompletedIds((prev) => new Set(prev).add(id));
  }, []);

  if (items.length === 0) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-sm text-zinc-400 italic">
          ALISA will write here when explaining visually
        </p>
      </div>
    );
  }

  // Determine which item should animate:
  // The LAST unified item that hasn't completed animation yet.
  const lastItem = items[items.length - 1];
  const lastShouldAnimate =
    isUnifiedItem(lastItem) && !completedIds.has(lastItem.id);

  return (
    <div className="whiteboard-surface space-y-0">
      {items.map((item, i) => {
        const isLast = i === items.length - 1;
        const shouldAnimate = isLast && lastShouldAnimate;

        return (
          <div key={item.id} className="group relative">
            {/* Subtle section divider (not before first item) */}
            {i > 0 && (
              <div className="my-6 flex items-center gap-4 px-1">
                <div className="h-px flex-1 bg-zinc-200/60 dark:bg-zinc-700/40" />
                <div className="h-1 w-1 rounded-full bg-zinc-300/60 dark:bg-zinc-600/40" />
                <div className="h-px flex-1 bg-zinc-200/60 dark:bg-zinc-700/40" />
              </div>
            )}

            {/* Remove button — appears on hover */}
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

            {/* Content */}
            <div className="relative">
              {shouldAnimate ? (
                <StreamingSection
                  item={item}
                  onComplete={() => handleAnimationComplete(item.id)}
                  scrollAnchorRef={bottomRef}
                />
              ) : (
                <StaticSection item={item} />
              )}
            </div>
          </div>
        );
      })}

      {/* Scroll anchor */}
      <div ref={bottomRef} className="h-1" />
    </div>
  );
}