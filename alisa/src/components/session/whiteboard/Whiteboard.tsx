// src/components/session/whiteboard/Whiteboard.tsx
//
// Flowing whiteboard that renders content like a notebook page.
// Supports typing animation, interactive inputs, and user editing.
//
// preSeenIds: item IDs that were already rendered in a previous mount.
// These skip the typing animation to prevent re-animation when the
// parent layout changes (e.g. canvas toggle causing remount).

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { X, Pencil, Check, RotateCcw } from "lucide-react";
import type { WhiteboardItem } from "@/hooks/useLiveSession.types";
import { useTypingAnimation } from "@/hooks/useTypingAnimation";
import { UnifiedMarkdownRenderer } from "./UnifiedMarkdownRenderer";

import { LatexRenderer } from "./LatexRenderer";
import { ImageRenderer } from "./ImageRenderer";
import { TableRenderer } from "./TableRenderer";
import { CodeRenderer } from "./CodeRenderer";
import { StepsRenderer } from "./StepsRenderer";
import { TextRenderer } from "./TextRenderer";
import { cn } from "@/lib/utils";

interface WhiteboardProps {
  items: WhiteboardItem[];
  /** Item IDs already seen/animated in a prior mount — skip animation for these. */
  preSeenIds?: Set<string>;
  onRemoveItem?: (id: string) => void;
  onInputChange?: (itemId: string, inputId: string, value: string) => void;
  /** Called when user saves an edit to a section's raw content */
  onEditContent?: (itemId: string, newContent: string) => void;
}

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

/** Items with input zones skip typing animation — users need to interact immediately */
function hasInputZones(item: WhiteboardItem): boolean {
  return item.contentType === "markdown" && /\{\{input:[^}]+\}\}/.test(item.content);
}

// -----------------------------------------------
// Inline edit overlay
// -----------------------------------------------

function EditOverlay({
  content,
  onSave,
  onCancel,
}: {
  content: string;
  onSave: (newContent: string) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(content);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const hasChanges = draft !== content;

  // Auto-focus and auto-resize
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.focus();
    el.style.height = "auto";
    el.style.height = `${Math.max(el.scrollHeight, 120)}px`;
  }, []);

  // Auto-resize on typing
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(el.scrollHeight, 120)}px`;
  }, [draft]);

  // Keyboard shortcuts
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCancel();
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && hasChanges) {
        e.preventDefault();
        onSave(draft);
      }
    },
    [draft, hasChanges, onSave, onCancel]
  );

  return (
    <div className="animate-in fade-in duration-200 rounded-xl border-2 border-blue-300 bg-white shadow-lg dark:border-blue-500/50 dark:bg-zinc-900">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-2 dark:border-zinc-800">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
          Editing section
        </span>
        <span className="text-[10px] text-zinc-400">
          {navigator.platform.includes("Mac") ? "⌘" : "Ctrl"}+Enter to save · Esc to cancel
        </span>
      </div>

      {/* Textarea */}
      <textarea
        ref={textareaRef}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={handleKeyDown}
        className="w-full resize-none bg-transparent p-4 font-mono text-[13px] leading-relaxed text-zinc-700 outline-none dark:text-zinc-300"
        spellCheck={false}
      />

      {/* Actions */}
      <div className="flex items-center justify-between border-t border-zinc-100 px-4 py-2 dark:border-zinc-800">
        <button
          onClick={() => setDraft(content)}
          disabled={!hasChanges}
          className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-600 disabled:opacity-30 disabled:cursor-not-allowed dark:hover:bg-zinc-800"
        >
          <RotateCcw className="h-3 w-3" />
          Reset
        </button>
        <div className="flex items-center gap-2">
          <button
            onClick={onCancel}
            className="rounded-lg px-3 py-1.5 text-xs text-zinc-500 transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            Cancel
          </button>
          <button
            onClick={() => onSave(draft)}
            disabled={!hasChanges}
            className="flex items-center gap-1 rounded-lg bg-blue-500 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-600 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Check className="h-3 w-3" />
            Save
          </button>
        </div>
      </div>
    </div>
  );
}

// -----------------------------------------------
// Streaming section — typing animation
// -----------------------------------------------

function StreamingSection({
  item,
  onComplete,
  scrollAnchorRef,
  onInputChange,
}: {
  item: WhiteboardItem;
  onComplete: () => void;
  scrollAnchorRef: React.RefObject<HTMLDivElement | null>;
  onInputChange?: (inputId: string, value: string) => void;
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

  const prevLenRef = useRef(0);
  useEffect(() => {
    if (displayed.length > prevLenRef.current && isAnimating) {
      if (displayed.length - prevLenRef.current > 200 || !isAnimating) {
        scrollAnchorRef.current?.scrollIntoView({ behavior: "smooth" });
        prevLenRef.current = displayed.length;
      }
    }
  }, [displayed.length, isAnimating, scrollAnchorRef]);

  return (
    <UnifiedMarkdownRenderer
      content={displayed}
      showCursor={isAnimating}
      inputs={item.inputs}
      locked={item.locked}
      onInputChange={onInputChange}
    />
  );
}

// -----------------------------------------------
// Static section
// -----------------------------------------------

function StaticSection({
  item,
  onInputChange,
}: {
  item: WhiteboardItem;
  onInputChange?: (inputId: string, value: string) => void;
}) {
  if (isUnifiedItem(item)) {
    return (
      <UnifiedMarkdownRenderer
        content={item.content}
        inputs={item.inputs}
        locked={item.locked}
        onInputChange={onInputChange}
      />
    );
  }
  return <LegacyItemRenderer item={item} />;
}

// -----------------------------------------------
// Main Whiteboard
// -----------------------------------------------

export function Whiteboard({
  items,
  preSeenIds,
  onRemoveItem,
  onInputChange,
  onEditContent,
}: WhiteboardProps) {
  const bottomRef = useRef<HTMLDivElement>(null);

  // Initialize completedIds with preSeenIds so previously-rendered
  // items are treated as already animated on mount.
  const [completedIds, setCompletedIds] = useState<Set<string>>(
    () => new Set(preSeenIds)
  );
  const completedIdsRef = useRef(completedIds);
  const [editingId, setEditingId] = useState<string | null>(null);

  useEffect(() => {
    completedIdsRef.current = completedIds;
  }, [completedIds]);

  useEffect(() => {
    const currentIds = new Set(items.map((i) => i.id));
    setCompletedIds((prev) => {
      const next = new Set<string>();
      for (const id of prev) {
        if (currentIds.has(id)) next.add(id);
      }
      return next;
    });
    // Close edit overlay if the item was removed
    if (editingId && !currentIds.has(editingId)) {
      setEditingId(null);
    }
  }, [items, editingId]);

  useEffect(() => {
    if (items.length > 0) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [items.length]);

  const handleAnimationComplete = useCallback((id: string) => {
    setCompletedIds((prev) => new Set(prev).add(id));
  }, []);

  const handleSaveEdit = useCallback(
    (itemId: string, newContent: string) => {
      onEditContent?.(itemId, newContent);
      setEditingId(null);
    },
    [onEditContent]
  );

  if (items.length === 0) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-sm text-zinc-400 italic">
          ALISA will write here when explaining visually
        </p>
      </div>
    );
  }

  const lastItem = items[items.length - 1];
  const lastShouldAnimate =
    isUnifiedItem(lastItem) &&
    !completedIds.has(lastItem.id) &&
    !hasInputZones(lastItem);

  return (
    <div className="whiteboard-surface space-y-0">
      {items.map((item, i) => {
        const isLast = i === items.length - 1;
        const shouldAnimate = isLast && lastShouldAnimate;
        const isEditing = editingId === item.id;
        const hasEdits = (item.userEdits?.length ?? 0) > 0;
        const canEdit = isUnifiedItem(item) && onEditContent && !shouldAnimate;

        const handleItemInputChange = onInputChange
          ? (inputId: string, value: string) => onInputChange(item.id, inputId, value)
          : undefined;

        return (
          <div key={item.id} className="group relative">
            {/* Section divider */}
            {i > 0 && (
              <div className="my-6 flex items-center gap-4 px-1">
                <div className="h-px flex-1 bg-zinc-200/60 dark:bg-zinc-700/40" />
                <div className="h-1 w-1 rounded-full bg-zinc-300/60 dark:bg-zinc-600/40" />
                <div className="h-px flex-1 bg-zinc-200/60 dark:bg-zinc-700/40" />
              </div>
            )}

            {/* Action buttons — top-right, appear on hover */}
            {!isEditing && (
              <div
                className={cn(
                  "absolute -top-2 right-0 z-10 flex items-center gap-1",
                  "opacity-0 transition-opacity group-hover:opacity-100"
                )}
              >
                {/* Edited badge */}
                {hasEdits && (
                  <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-amber-600 dark:bg-amber-500/20 dark:text-amber-400">
                    edited
                  </span>
                )}

                {/* Edit button */}
                {canEdit && (
                  <button
                    onClick={() => setEditingId(item.id)}
                    className={cn(
                      "rounded-full p-1",
                      "bg-white shadow-sm border border-zinc-200",
                      "text-zinc-300 transition-all",
                      "hover:bg-zinc-50 hover:text-blue-500",
                      "dark:bg-zinc-800 dark:border-zinc-700 dark:text-zinc-600 dark:hover:text-blue-400"
                    )}
                    title="Edit section"
                  >
                    <Pencil className="h-3 w-3" />
                  </button>
                )}

                {/* Remove button */}
                {onRemoveItem && (
                  <button
                    onClick={() => onRemoveItem(item.id)}
                    className={cn(
                      "rounded-full p-1",
                      "bg-white shadow-sm border border-zinc-200",
                      "text-zinc-300 transition-all",
                      "hover:bg-zinc-50 hover:text-zinc-500",
                      "dark:bg-zinc-800 dark:border-zinc-700 dark:text-zinc-600 dark:hover:bg-zinc-700 dark:hover:text-zinc-400"
                    )}
                    title="Remove section"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            )}

            {/* Content or edit overlay */}
            <div className="relative">
              {isEditing ? (
                <EditOverlay
                  content={item.content}
                  onSave={(newContent) => handleSaveEdit(item.id, newContent)}
                  onCancel={() => setEditingId(null)}
                />
              ) : shouldAnimate ? (
                <StreamingSection
                  item={item}
                  onComplete={() => handleAnimationComplete(item.id)}
                  scrollAnchorRef={bottomRef}
                  onInputChange={handleItemInputChange}
                />
              ) : (
                <StaticSection
                  item={item}
                  onInputChange={handleItemInputChange}
                />
              )}
            </div>

            {/* Persistent "edited" indicator below content (always visible, not just on hover) */}
            {hasEdits && !isEditing && (
              <div className="mt-1.5 flex items-center gap-1 pl-1">
                <Pencil className="h-2.5 w-2.5 text-amber-400/60" />
                <span className="text-[10px] text-amber-400/60">
                  Edited by you
                </span>
              </div>
            )}
          </div>
        );
      })}

      <div ref={bottomRef} className="h-1" />
    </div>
  );
}