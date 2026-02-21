"use client";

import { useEffect, useRef, useState } from "react";
import type { TranscriptEntry } from "@/lib/types";

interface TranscriptProps {
  entries: TranscriptEntry[];
}

export function Transcript({ entries }: TranscriptProps) {
  const [expanded, setExpanded] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current && expanded) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [entries, expanded]);

  if (entries.length === 0) return null;

  // Show latest entry as a small pill
  const latest = entries[entries.length - 1];

  return (
    <div className="w-full max-w-lg">
      {/* Collapsed: just show latest */}
      {!expanded && (
        <button
          onClick={() => setExpanded(true)}
          className="w-full text-left px-4 py-2 rounded-xl bg-slate-800/40 
            border border-slate-700/30 text-slate-400 text-sm truncate
            hover:border-slate-600/50 transition-all"
        >
          <span className="text-xs text-slate-500 mr-2">
            {latest.source === "user" ? "You:" : "ALISA:"}
          </span>
          {latest.text}
        </button>
      )}

      {/* Expanded: full transcript */}
      {expanded && (
        <div className="bg-slate-800/60 backdrop-blur-sm rounded-2xl border border-slate-700/50 overflow-hidden">
          <div className="flex items-center justify-between px-4 py-2 border-b border-slate-700/30">
            <span className="text-slate-400 text-xs font-medium">Transcript</span>
            <button
              onClick={() => setExpanded(false)}
              className="text-slate-500 hover:text-slate-300 text-xs"
            >
              Minimize
            </button>
          </div>
          <div ref={scrollRef} className="max-h-48 overflow-y-auto px-4 py-2 space-y-2">
            {entries.map((entry, i) => (
              <div key={i} className="text-sm">
                <span
                  className={`text-xs font-medium mr-2 ${
                    entry.source === "user" ? "text-indigo-400" : "text-purple-400"
                  }`}
                >
                  {entry.source === "user" ? "You" : "ALISA"}:
                </span>
                <span className="text-slate-300">{entry.text}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}