// src/components/session/whiteboard/MermaidRenderer.tsx
//
// Renders Mermaid diagram code into SVG on the whiteboard.
//
// Uses mermaid.render() programmatically to avoid DOM conflicts with React.
// The SVG string is stored in state and injected via dangerouslySetInnerHTML,
// so React stays in control of the DOM at all times.
//
// Features:
//   - Unique render IDs per instance (supports multiple diagrams)
//   - Graceful error fallback showing raw code
//   - Re-renders when code changes (e.g. after AI edit)
//   - Zoom toggle for large diagrams
//   - Lazy mermaid initialization (once globally)

"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { AlertCircle, Copy, Check, ZoomIn, ZoomOut } from "lucide-react";
import { cn } from "@/lib/utils";

interface MermaidRendererProps {
  code: string;
  title?: string;
}

// Global init flag — mermaid.initialize() should only run once
let mermaidInitialized = false;

async function ensureMermaidInit() {
  if (mermaidInitialized) return;

  const mermaid = (await import("mermaid")).default;
  mermaid.initialize({
    startOnLoad: false,
    theme: "default",
    securityLevel: "loose",
    fontFamily: "inherit",
    flowchart: { useMaxWidth: true, htmlLabels: true, curve: "basis" },
    sequence: { useMaxWidth: true },
  });

  mermaidInitialized = true;
}

export function MermaidRenderer({ code, title }: MermaidRendererProps) {
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoomed, setZoomed] = useState(false);
  const [copied, setCopied] = useState(false);

  // Unique ID per component instance — mermaid.render() requires one
  const reactId = useId();
  const renderIdRef = useRef(
    `mermaid-${reactId.replace(/:/g, "")}-${Math.random().toString(36).slice(2, 6)}`
  );

  // Strip any leftover ```mermaid fences the AI might include
  const cleanCode = code
    .replace(/^```mermaid\s*\n?/i, "")
    .replace(/\n?```\s*$/, "")
    .trim();

  useEffect(() => {
    if (!cleanCode) return;

    let cancelled = false;

    (async () => {
      try {
        await ensureMermaidInit();
        const mermaid = (await import("mermaid")).default;

        const { svg: renderedSvg } = await mermaid.render(
          renderIdRef.current,
          cleanCode
        );

        if (!cancelled) {
          setSvg(renderedSvg);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          const msg =
            err instanceof Error ? err.message : "Failed to render diagram";
          console.warn("[MermaidRenderer] Parse error:", msg);
          setSvg(null);
          setError(msg);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [cleanCode]);

  const handleCopy = useCallback(() => {
    navigator.clipboard.writeText(cleanCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [cleanCode]);

  // --- Error state: show raw code with error message ---
  if (error) {
    return (
      <div className="my-4 space-y-3">
        {title && (
          <h3 className="text-base font-semibold text-zinc-800 dark:text-zinc-200">
            {title}
          </h3>
        )}
        <div className="overflow-hidden rounded-xl border border-red-200 bg-red-50/50 dark:border-red-500/20 dark:bg-red-500/5">
          <div className="flex items-center gap-2 border-b border-red-200/60 px-4 py-2 dark:border-red-500/15">
            <AlertCircle className="h-3.5 w-3.5 text-red-400" />
            <span className="text-[11px] font-medium text-red-500">
              Diagram syntax error
            </span>
            <span className="flex-1" />
            <button
              onClick={handleCopy}
              className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-red-400 transition-colors hover:bg-red-100 hover:text-red-600 dark:hover:bg-red-500/10"
            >
              {copied ? (
                <>
                  <Check className="h-3 w-3" /> Copied
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" /> Copy
                </>
              )}
            </button>
          </div>
          <pre className="overflow-x-auto p-4 text-[13px] leading-relaxed text-zinc-600 dark:text-zinc-400">
            <code>{cleanCode}</code>
          </pre>
        </div>
      </div>
    );
  }

  // --- Loading state ---
  if (!svg) {
    return (
      <div className="my-4 space-y-3">
        {title && (
          <h3 className="text-base font-semibold text-zinc-800 dark:text-zinc-200">
            {title}
          </h3>
        )}
        <div className="flex h-32 items-center justify-center rounded-xl border border-zinc-200 bg-zinc-50/50 dark:border-zinc-700 dark:bg-zinc-800/30">
          <div className="flex items-center gap-2 text-sm text-zinc-400">
            <div className="h-4 w-4 animate-spin rounded-full border-2 border-zinc-300 border-t-blue-500" />
            Rendering diagram...
          </div>
        </div>
      </div>
    );
  }

  // --- Success: rendered SVG ---
  return (
    <div className="my-4 space-y-3">
      {title && (
        <h3 className="text-base font-semibold text-zinc-800 dark:text-zinc-200">
          {title}
        </h3>
      )}
      <div className="group relative">
        <div
          className={cn(
            "overflow-x-auto rounded-xl border border-zinc-200 bg-white p-4 transition-all dark:border-zinc-700 dark:bg-zinc-900",
            zoomed ? "cursor-zoom-out" : "cursor-zoom-in",
            "[&_svg]:max-w-full [&_svg]:h-auto",
            zoomed && "[&_svg]:max-w-none"
          )}
          onClick={() => setZoomed((z) => !z)}
          dangerouslySetInnerHTML={{ __html: svg }}
        />

        {/* Action buttons — top-right on hover */}
        <div className="absolute right-2 top-2 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
          <button
            onClick={(e) => {
              e.stopPropagation();
              handleCopy();
            }}
            className="rounded-lg bg-black/50 p-1.5 text-white backdrop-blur-sm transition-colors hover:bg-black/70"
            title="Copy diagram code"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              setZoomed((z) => !z);
            }}
            className="rounded-lg bg-black/50 p-1.5 text-white backdrop-blur-sm transition-colors hover:bg-black/70"
            title={zoomed ? "Zoom out" : "Zoom in"}
          >
            {zoomed ? (
              <ZoomOut className="h-3.5 w-3.5" />
            ) : (
              <ZoomIn className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}