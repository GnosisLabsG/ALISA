// src/components/session/DebugPanel.tsx
//
// Collapsible debug panel that shows the session event timeline.
// Activated via ?debug=1 query param or Ctrl+Shift+D shortcut.
//
// Features:
//   - Live-updating event feed (auto-scrolls)
//   - Color-coded event types
//   - Filter by event category
//   - Copy / download full log
//   - Collapse to a small pill showing event count

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Bug, ChevronDown, ChevronUp, Copy, Download, Trash2, Filter } from "lucide-react";
import { cn } from "@/lib/utils";
import type { SessionLogger, SessionEvent } from "@/lib/session/logger";

interface DebugPanelProps {
  logger: SessionLogger | null;
}

// Color map for event type prefixes
const TYPE_COLORS: Record<string, string> = {
  "ws:": "text-blue-400",
  "ai:": "text-violet-400",
  "tool:": "text-amber-400",
  "send:": "text-cyan-400",
  "event:": "text-emerald-400",
  "gate:": "text-orange-400",
  "health:": "text-zinc-500",
  "session:": "text-pink-400",
  "reconnect:": "text-red-400",
  "upload:": "text-teal-400",
};

function getTypeColor(type: string): string {
  for (const [prefix, color] of Object.entries(TYPE_COLORS)) {
    if (type.startsWith(prefix)) return color;
  }
  return "text-zinc-400";
}

function formatTime(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const min = Math.floor(ms / 60_000);
  const sec = Math.floor((ms % 60_000) / 1000);
  return `${min}m${sec}s`;
}

const CATEGORIES = ["all", "ws", "ai", "tool", "event", "reconnect", "upload", "send", "gate", "health", "session"];

export function DebugPanel({ logger }: DebugPanelProps) {
  const [visible, setVisible] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [events, setEvents] = useState<SessionEvent[]>([]);
  const [filter, setFilter] = useState("all");
  const [copied, setCopied] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const autoScrollRef = useRef(true);

  // Check for ?debug=1 on mount
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("debug") === "1") {
      setVisible(true);
      setExpanded(true);
    }
  }, []);

  // Ctrl+Shift+D toggle
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.shiftKey && e.key === "D") {
        e.preventDefault();
        setVisible((v) => !v);
        setExpanded(true);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  // Subscribe to live events
  useEffect(() => {
    if (!logger) return;

    // Load existing events
    setEvents(logger.getEvents());

    const unsub = logger.subscribe((event) => {
      setEvents((prev) => [...prev, event]);
    });

    return unsub;
  }, [logger]);

  // Auto-scroll to bottom when new events arrive
  useEffect(() => {
    if (autoScrollRef.current && expanded) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [events.length, expanded]);

  // Detect manual scroll to disable auto-scroll
  const handleScroll = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    autoScrollRef.current = atBottom;
  }, []);

  const filteredEvents = filter === "all"
    ? events
    : events.filter((e) => e.type.startsWith(`${filter}:`));

  const handleCopy = useCallback(() => {
    if (!logger) return;
    navigator.clipboard.writeText(JSON.stringify(logger.export(), null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [logger]);

  const handleDownload = useCallback(() => {
    if (!logger) return;
    const data = JSON.stringify(logger.export(), null, 2);
    const blob = new Blob([data], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `session-log-${logger.sessionId.slice(0, 8)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [logger]);

  const handleClear = useCallback(() => {
    logger?.flush();
    setEvents([]);
  }, [logger]);

  if (!visible) return null;

  // Collapsed pill
  if (!expanded) {
    return (
      <button
        onClick={() => setExpanded(true)}
        className="fixed bottom-3 right-3 z-50 flex items-center gap-1.5 rounded-full bg-zinc-900 px-3 py-1.5 text-xs font-mono text-zinc-400 shadow-lg transition-all hover:bg-zinc-800 hover:text-zinc-200"
      >
        <Bug className="h-3 w-3" />
        <span>{events.length}</span>
        <ChevronUp className="h-3 w-3" />
      </button>
    );
  }

  return (
    <div className="fixed bottom-0 right-0 z-50 flex w-full flex-col sm:bottom-3 sm:right-3 sm:w-[420px] sm:rounded-xl overflow-hidden border border-zinc-800 bg-zinc-950 shadow-2xl">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-zinc-800 px-3 py-2">
        <div className="flex items-center gap-2">
          <Bug className="h-3.5 w-3.5 text-violet-400" />
          <span className="text-xs font-semibold text-zinc-300">Session Log</span>
          <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] font-mono text-zinc-500">
            {filteredEvents.length}
          </span>
          {logger && (
            <span className="text-[10px] text-zinc-600">
              {formatTime(logger.elapsed)}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={handleCopy}
            className="rounded p-1 text-zinc-600 transition-colors hover:bg-zinc-800 hover:text-zinc-400"
            title="Copy log JSON"
          >
            <Copy className="h-3 w-3" />
          </button>
          <button
            onClick={handleDownload}
            className="rounded p-1 text-zinc-600 transition-colors hover:bg-zinc-800 hover:text-zinc-400"
            title="Download log"
          >
            <Download className="h-3 w-3" />
          </button>
          <button
            onClick={handleClear}
            className="rounded p-1 text-zinc-600 transition-colors hover:bg-zinc-800 hover:text-red-400"
            title="Clear events"
          >
            <Trash2 className="h-3 w-3" />
          </button>
          <button
            onClick={() => setExpanded(false)}
            className="rounded p-1 text-zinc-600 transition-colors hover:bg-zinc-800 hover:text-zinc-400"
            title="Collapse"
          >
            <ChevronDown className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* Filter bar */}
      <div className="flex items-center gap-1 border-b border-zinc-800/50 px-3 py-1.5 overflow-x-auto scrollbar-hide">
        <Filter className="h-3 w-3 shrink-0 text-zinc-600" />
        {CATEGORIES.map((cat) => (
          <button
            key={cat}
            onClick={() => setFilter(cat)}
            className={cn(
              "shrink-0 rounded px-2 py-0.5 text-[10px] font-medium transition-colors",
              filter === cat
                ? "bg-zinc-800 text-zinc-200"
                : "text-zinc-600 hover:text-zinc-400"
            )}
          >
            {cat}
          </button>
        ))}
      </div>

      {/* Event list */}
      <div
        ref={containerRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto font-mono text-[11px] leading-relaxed"
        style={{ maxHeight: "min(50dvh, 400px)" }}
      >
        {filteredEvents.length === 0 ? (
          <div className="flex h-20 items-center justify-center text-zinc-700">
            {logger ? "Waiting for events..." : "No active session"}
          </div>
        ) : (
          <div className="space-y-px p-1.5">
            {filteredEvents.map((event, i) => (
              <EventRow key={i} event={event} />
            ))}
            <div ref={bottomRef} />
          </div>
        )}
      </div>

      {/* Copied toast */}
      {copied && (
        <div className="absolute top-10 left-1/2 -translate-x-1/2 rounded-lg bg-emerald-500 px-3 py-1 text-[10px] font-medium text-white animate-in fade-in zoom-in-90 duration-150">
          Copied to clipboard
        </div>
      )}
    </div>
  );
}

function EventRow({ event }: { event: SessionEvent }) {
  const [detailOpen, setDetailOpen] = useState(false);
  const hasDetail = event.detail && Object.keys(event.detail).length > 0;

  return (
    <div
      className={cn(
        "group rounded px-2 py-0.5 transition-colors",
        hasDetail ? "cursor-pointer hover:bg-zinc-900" : ""
      )}
      onClick={() => hasDetail && setDetailOpen((v) => !v)}
    >
      <div className="flex items-baseline gap-2">
        {/* Timestamp */}
        <span className="shrink-0 text-zinc-700 w-[52px] text-right tabular-nums">
          {formatTime(event.t)}
        </span>

        {/* Event type */}
        <span className={cn("shrink-0 font-medium", getTypeColor(event.type))}>
          {event.type}
        </span>

        {/* Inline preview of key detail fields */}
        {hasDetail && !detailOpen && (
          <span className="truncate text-zinc-600">
            {getInlinePreview(event.detail!)}
          </span>
        )}
      </div>

      {/* Expanded detail */}
      {detailOpen && hasDetail && (
        <pre className="mt-1 ml-[60px] whitespace-pre-wrap break-all rounded bg-zinc-900/50 p-2 text-[10px] text-zinc-500">
          {JSON.stringify(event.detail, null, 2)}
        </pre>
      )}
    </div>
  );
}

/** Pick the most useful field(s) for a one-line preview. */
function getInlinePreview(detail: Record<string, unknown>): string {
  const parts: string[] = [];

  // Prioritize these fields for inline display
  const priorityKeys = ["name", "from", "to", "code", "reason", "error", "preview", "durationMs", "attempt", "fileName"];
  for (const key of priorityKeys) {
    if (key in detail) {
      const val = detail[key];
      if (typeof val === "string") {
        parts.push(`${key}="${val.length > 40 ? val.slice(0, 40) + "…" : val}"`);
      } else {
        parts.push(`${key}=${String(val)}`);
      }
    }
    if (parts.length >= 3) break;
  }

  return parts.join("  ");
}