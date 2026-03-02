// src/components/session/whiteboard/UnifiedMarkdownRenderer.tsx
//
// Single renderer that handles ALL whiteboard content:
// - Inline & display math via KaTeX
// - Fenced code blocks with copy button
// - GFM tables, strikethrough, task lists
// - Images (including knowledge base Supabase URLs)
// - Standard markdown prose, lists, headings
//
// Replaces the 6 separate type-specific renderers with one
// unified component that lets the AI write naturally.

"use client";

import { useState, useCallback } from "react";
import ReactMarkdown from "react-markdown";
import remarkMath from "remark-math";
import remarkGfm from "remark-gfm";
import rehypeKatex from "rehype-katex";
import rehypeRaw from "rehype-raw";
import "katex/dist/katex.min.css";
import { Check, Copy, ZoomIn, ZoomOut, ImageOff } from "lucide-react";
import { cn } from "@/lib/utils";

// -----------------------------------------------
// Code block with language label + copy button
// -----------------------------------------------

function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = useCallback(() => {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [code]);

  return (
    <div className="my-4 overflow-hidden rounded-xl border border-zinc-700 bg-zinc-900">
      <div className="flex items-center justify-between border-b border-zinc-700/50 px-4 py-2">
        <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
          {language}
        </span>
        <button
          onClick={handleCopy}
          className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-200"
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
      <pre className="overflow-x-auto p-4 text-[13px] leading-relaxed">
        <code className="text-zinc-100">{code}</code>
      </pre>
    </div>
  );
}

// -----------------------------------------------
// Zoomable image component
// -----------------------------------------------

function WhiteboardImage({
  src,
  alt,
}: {
  src: string;
  alt: string;
}) {
  const [status, setStatus] = useState<"loading" | "loaded" | "error">(
    "loading"
  );
  const [zoomed, setZoomed] = useState(false);

  return (
    <div className="relative my-4">
      {status === "loading" && (
        <div className="flex h-48 items-center justify-center rounded-xl bg-zinc-100 dark:bg-zinc-800">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-zinc-300 border-t-blue-500" />
        </div>
      )}

      {status === "error" && (
        <div className="flex h-48 flex-col items-center justify-center gap-2 rounded-xl bg-zinc-100 dark:bg-zinc-800">
          <ImageOff className="h-8 w-8 text-zinc-400" />
          <p className="text-xs text-zinc-400">Failed to load image</p>
        </div>
      )}

      <div
        className={cn(
          "overflow-hidden rounded-xl transition-all duration-300",
          zoomed ? "cursor-zoom-out" : "cursor-zoom-in",
          status !== "loaded" && "hidden"
        )}
        onClick={() => setZoomed((z) => !z)}
      >
        <img
          src={src}
          alt={alt || "Whiteboard image"}
          onLoad={() => setStatus("loaded")}
          onError={() => setStatus("error")}
          className={cn(
            "w-full rounded-xl border border-zinc-200 object-contain transition-transform duration-300 dark:border-zinc-700",
            zoomed ? "max-h-none scale-100" : "max-h-[500px]"
          )}
        />
      </div>

      {status === "loaded" && (
        <button
          onClick={() => setZoomed((z) => !z)}
          className="absolute bottom-2 right-2 rounded-lg bg-black/50 p-1.5 text-white backdrop-blur-sm transition-opacity hover:bg-black/70"
        >
          {zoomed ? (
            <ZoomOut className="h-3.5 w-3.5" />
          ) : (
            <ZoomIn className="h-3.5 w-3.5" />
          )}
        </button>
      )}
    </div>
  );
}

// -----------------------------------------------
// Step-style ordered list
// Uses a wrapper that tracks its own numbering
// -----------------------------------------------

function StepList({ children }: { children: React.ReactNode }) {
  // Inject step numbers by cloning children with an index
  const items = Array.isArray(children) ? children : [children];
  let stepNum = 0;

  return (
    <div className="my-4 space-y-2.5">
      {items.map((child, i) => {
        // Only count actual list items (skip whitespace text nodes)
        if (child && typeof child === "object" && "props" in child) {
          stepNum++;
          return (
            <div
              key={i}
              className="flex gap-3 rounded-xl border border-zinc-100 bg-zinc-50/50 p-3 dark:border-zinc-800/50 dark:bg-zinc-900/30"
            >
              <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-500 text-[11px] font-bold text-white mt-0.5">
                {stepNum}
              </div>
              <div className="min-w-0 flex-1 text-sm leading-relaxed [&>p]:my-0">
                {child.props.children}
              </div>
            </div>
          );
        }
        return null;
      })}
    </div>
  );
}

// -----------------------------------------------
// Main renderer
// -----------------------------------------------

interface UnifiedMarkdownRendererProps {
  content: string;
  /** Show a blinking writing cursor after the content */
  showCursor?: boolean;
}

export function UnifiedMarkdownRenderer({
  content,
  showCursor,
}: UnifiedMarkdownRendererProps) {
  // Pre-process: handle <image-link> tags from knowledge base
  const processed = content.replace(
    /<image-link>(.*?)<\/image-link>/g,
    "![]($1)"
  );

  return (
    <div
      className={cn(
        "whiteboard-content",
        // Prose styling — clean notebook feel
        "text-[15px] leading-relaxed text-zinc-700 dark:text-zinc-300",
        // Headings
        "[&_h1]:mt-6 [&_h1]:mb-3 [&_h1]:text-xl [&_h1]:font-bold [&_h1]:text-zinc-800 dark:[&_h1]:text-zinc-100",
        "[&_h2]:mt-5 [&_h2]:mb-2.5 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-zinc-800 dark:[&_h2]:text-zinc-100",
        "[&_h3]:mt-4 [&_h3]:mb-2 [&_h3]:text-base [&_h3]:font-semibold [&_h3]:text-zinc-800 dark:[&_h3]:text-zinc-100",
        // Paragraphs
        "[&_p]:my-2.5 [&_p]:leading-relaxed",
        // Lists
        "[&_ul]:my-3 [&_ul]:pl-5 [&_ul]:list-disc [&_ul]:space-y-1",
        "[&_li]:leading-relaxed",
        // Blockquotes
        "[&_blockquote]:my-3 [&_blockquote]:border-l-3 [&_blockquote]:border-zinc-300 [&_blockquote]:pl-4 [&_blockquote]:italic [&_blockquote]:text-zinc-500",
        // Horizontal rules
        "[&_hr]:my-6 [&_hr]:border-zinc-200 dark:[&_hr]:border-zinc-700",
        // Strong / emphasis
        "[&_strong]:font-semibold [&_strong]:text-zinc-800 dark:[&_strong]:text-zinc-200",
        // KaTeX display math
        "[&_.katex-display]:my-4 [&_.katex-display]:overflow-x-auto [&_.katex-display]:py-1",
        // KaTeX inline — slight size bump for readability
        "[&_.katex]:text-[1em]"
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkMath, remarkGfm]}
        rehypePlugins={[rehypeKatex, rehypeRaw]}
        components={{
          // --- Code: inline vs block ---
          code({ className, children, ...props }) {
            const match = /language-(\w+)/.exec(className || "");

            // Block code (has language class from fenced block)
            if (match) {
              const code = String(children).replace(/\n$/, "");
              return <CodeBlock language={match[1]} code={code} />;
            }

            // Inline code
            return (
              <code
                className="rounded bg-zinc-100 px-1.5 py-0.5 text-[0.9em] font-mono text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200"
                {...props}
              >
                {children}
              </code>
            );
          },

          // --- Pre: pass through (CodeBlock handles its own wrapper) ---
          pre({ children }) {
            return <>{children}</>;
          },

          // --- Images: zoomable ---
          img({ src, alt }) {
            if (!src) return null;
            return <WhiteboardImage src={src} alt={alt || ""} />;
          },

          // --- Tables: styled like the old TableRenderer ---
          table({ children }) {
            return (
              <div className="my-4 overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-700">
                <table className="w-full border-collapse text-sm">
                  {children}
                </table>
              </div>
            );
          },
          thead({ children }) {
            return (
              <thead className="bg-zinc-50 dark:bg-zinc-800/60">
                {children}
              </thead>
            );
          },
          th({ children }) {
            return (
              <th className="border-b border-zinc-200 px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
                {children}
              </th>
            );
          },
          td({ children }) {
            return (
              <td className="border-b border-zinc-100 px-4 py-2.5 text-zinc-700 dark:border-zinc-800 dark:text-zinc-300">
                {children}
              </td>
            );
          },
          tr({ children }) {
            return (
              <tr className="transition-colors hover:bg-zinc-50/50 dark:hover:bg-zinc-800/30 last:[&_td]:border-b-0">
                {children}
              </tr>
            );
          },

          // --- Ordered lists: rendered as visual step cards ---
          ol({ children }) {
            return <StepList>{children}</StepList>;
          },

          // --- Unordered lists: normal bullet styling ---
          ul({ children }) {
            return (
              <ul className="my-3 space-y-1.5 pl-5 list-disc marker:text-zinc-400 dark:marker:text-zinc-500">
                {children}
              </ul>
            );
          },

          // --- List items: default rendering (step styling handled by StepList) ---
          li({ children }) {
            return <li className="leading-relaxed">{children}</li>;
          },
        }}
      >
        {processed}
      </ReactMarkdown>

      {/* Blinking writing cursor */}
      {showCursor && (
        <span
          className="inline-block h-[1.1em] w-[2px] translate-y-[2px] rounded-full bg-blue-500 animate-pulse"
          aria-hidden
        />
      )}
    </div>
  );
}