// src/components/session/whiteboard/UnifiedMarkdownRenderer.tsx
//
// Single renderer for ALL whiteboard content.
//
// Key design: interactive {{input}} fields are rendered OUTSIDE of
// ReactMarkdown's tree. We split content at input boundaries and
// render markdown segments + input components as siblings.
// This prevents ReactMarkdown's remounting behavior from destroying
// input focus/state (known upstream issue, won't be fixed).

"use client";

import { useState, useCallback, useEffect, useRef, useMemo } from "react";
import ReactMarkdown from "react-markdown";
import remarkMath from "remark-math";
import remarkGfm from "remark-gfm";
import rehypeKatex from "rehype-katex";
import rehypeRaw from "rehype-raw";
import "katex/dist/katex.min.css";
import { Check, Copy, ZoomIn, ZoomOut, ImageOff, Lock } from "lucide-react";
import { cn } from "@/lib/utils";
import { MermaidRenderer } from "./MermaidRenderer";

// -----------------------------------------------
// Content segmenting: split at {{input:...}} boundaries
// -----------------------------------------------

interface MarkdownSegment {
  type: "markdown";
  content: string;
}

interface InputSegment {
  type: "input";
  inputId: string;
  placeholder: string;
}

type ContentSegment = MarkdownSegment | InputSegment;

const INPUT_PATTERN = /\{\{input:([^:}]+):([^}]*)\}\}/g;

/**
 * Split content string into alternating markdown and input segments.
 * Input zones are extracted so they can be rendered outside ReactMarkdown.
 */
function splitContentIntoSegments(content: string): ContentSegment[] {
  const segments: ContentSegment[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  // Reset the regex
  INPUT_PATTERN.lastIndex = 0;

  while ((match = INPUT_PATTERN.exec(content)) !== null) {
    // Markdown text before this input
    if (match.index > lastIdx) {
      segments.push({
        type: "markdown",
        content: content.slice(lastIdx, match.index),
      });
    }

    segments.push({
      type: "input",
      inputId: match[1],
      placeholder: match[2] || "Type your answer...",
    });

    lastIdx = match.index + match[0].length;
  }

  // Remaining markdown after last input
  if (lastIdx < content.length) {
    segments.push({
      type: "markdown",
      content: content.slice(lastIdx),
    });
  }

  // If no inputs found, return single markdown segment
  if (segments.length === 0) {
    segments.push({ type: "markdown", content });
  }

  return segments;
}

// -----------------------------------------------
// Preprocessing: highlights, image-link tags
// (applied only to markdown segments, NOT inputs)
// -----------------------------------------------

function transformUnprotectedText(
  content: string,
  transform: (text: string) => string
): string {
  const protectedPattern =
    /```[\s\S]*?```|\$\$[\s\S]*?\$\$|<[^>]+style="[^"]*"[^>]*>[\s\S]*?<\/[^>]+>/g;
  const parts: string[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = protectedPattern.exec(content)) !== null) {
    parts.push(transform(content.slice(lastIdx, match.index)));
    parts.push(match[0]);
    lastIdx = match.index + match[0].length;
  }

  parts.push(transform(content.slice(lastIdx)));
  return parts.join("");
}

function preprocessMarkdown(content: string): string {
  let processed = content.replace(
    /<image-link>(.*?)<\/image-link>/g,
    "![]($1)"
  );

  processed = transformUnprotectedText(processed, (text) => {
    return text.replace(/==((?:(?!==)[^\n])+)==/g, "<mark>$1</mark>");
  });

  return processed;
}

// -----------------------------------------------
// Interactive input field (stable, outside ReactMarkdown)
// -----------------------------------------------

function WhiteboardInputField({
  inputId,
  placeholder,
  value,
  locked,
  onChange,
}: {
  inputId: string;
  placeholder: string;
  value: string;
  locked: boolean;
  onChange: (value: string) => void;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Auto-resize
  useEffect(() => {
    const el = textareaRef.current;
    if (!el || locked) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(el.scrollHeight, 48)}px`;
  }, [value, locked]);

  if (locked) {
    return (
      <div className="my-3 rounded-xl border border-zinc-200 bg-zinc-50/80 p-3 dark:border-zinc-700 dark:bg-zinc-800/50">
        <div className="mb-1.5 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
          <Lock className="h-2.5 w-2.5" />
          Your answer
        </div>
        {value.trim() ? (
          <p className="text-sm leading-relaxed text-zinc-700 dark:text-zinc-300 whitespace-pre-wrap">
            {value}
          </p>
        ) : (
          <p className="text-sm italic text-zinc-400 dark:text-zinc-500">
            No answer provided
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="my-3 rounded-xl border-2 border-dashed border-blue-300/60 bg-white/80 p-1 transition-colors focus-within:border-blue-400 focus-within:bg-white dark:border-blue-500/30 dark:bg-zinc-900/50 dark:focus-within:border-blue-500/50">
      <textarea
        ref={textareaRef}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="w-full resize-none rounded-lg bg-transparent p-3 text-sm leading-relaxed text-zinc-700 outline-none placeholder:text-zinc-400/70 dark:text-zinc-300 dark:placeholder:text-zinc-500"
        rows={2}
      />
    </div>
  );
}

// -----------------------------------------------
// Code block with copy button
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
// Zoomable image
// -----------------------------------------------

function WhiteboardImage({ src, alt }: { src: string; alt: string }) {
  const [status, setStatus] = useState<"loading" | "loaded" | "error">("loading");
  const [zoomed, setZoomed] = useState(false);

  return (
    <span className="block relative my-4">
      {status === "loading" && (
        <span className="flex h-48 items-center justify-center rounded-xl bg-zinc-100 dark:bg-zinc-800">
          <span className="block h-8 w-8 animate-spin rounded-full border-2 border-zinc-300 border-t-blue-500" />
        </span>
      )}

      {status === "error" && (
        <span className="flex h-48 flex-col items-center justify-center gap-2 rounded-xl bg-zinc-100 dark:bg-zinc-800">
          <ImageOff className="h-8 w-8 text-zinc-400" />
          <span className="text-xs text-zinc-400">Failed to load image</span>
        </span>
      )}

      <span
        className={cn(
          "block overflow-hidden rounded-xl transition-all duration-300",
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
      </span>

      {status === "loaded" && (
        <button
          onClick={() => setZoomed((z) => !z)}
          className="absolute bottom-2 right-2 rounded-lg bg-black/50 p-1.5 text-white backdrop-blur-sm transition-opacity hover:bg-black/70"
        >
          {zoomed ? <ZoomOut className="h-3.5 w-3.5" /> : <ZoomIn className="h-3.5 w-3.5" />}
        </button>
      )}
    </span>
  );
}

// -----------------------------------------------
// Step-style ordered list
// -----------------------------------------------

function StepList({ children }: { children: React.ReactNode }) {
  const items = Array.isArray(children) ? children : [children];
  let stepNum = 0;

  return (
    <div className="my-4 space-y-2.5">
      {items.map((child, i) => {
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
// Safe paragraph: renders as <div> when children
// contain block-level elements (images, code, etc.)
// to prevent <p> > <div> hydration errors.
// -----------------------------------------------

function hasBlockChildren(children: React.ReactNode): boolean {
  if (!children) return false;

  const childArray = Array.isArray(children) ? children : [children];

  for (const child of childArray) {
    if (!child || typeof child !== "object") continue;

    // Check React elements
    if ("type" in child) {
      // Our custom components that render block-level elements
      if (
        child.type === WhiteboardImage ||
        child.type === CodeBlock ||
        child.type === StepList ||
        child.type === MermaidRenderer
      ) {
        return true;
      }

      // Native HTML block elements that might come through rehype-raw
      if (
        typeof child.type === "string" &&
        ["div", "pre", "table", "ul", "ol", "blockquote", "hr", "figure"].includes(child.type)
      ) {
        return true;
      }

      // Recurse into children of wrapper elements
      if ("props" in child && child.props?.children) {
        if (hasBlockChildren(child.props.children)) return true;
      }
    }
  }

  return false;
}

function SafeParagraph({ children }: { children?: React.ReactNode }) {
  if (hasBlockChildren(children)) {
    return <div className="my-2.5 leading-relaxed">{children}</div>;
  }
  return <p>{children}</p>;
}

// -----------------------------------------------
// Markdown-only renderer (no input handling)
// -----------------------------------------------

const markdownClassName = cn(
  "whiteboard-content",
  "text-[15px] leading-relaxed text-zinc-700 dark:text-zinc-300",
  "[&_h1]:mt-6 [&_h1]:mb-3 [&_h1]:text-xl [&_h1]:font-bold [&_h1]:text-zinc-800 dark:[&_h1]:text-zinc-100",
  "[&_h2]:mt-5 [&_h2]:mb-2.5 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-zinc-800 dark:[&_h2]:text-zinc-100",
  "[&_h3]:mt-4 [&_h3]:mb-2 [&_h3]:text-base [&_h3]:font-semibold [&_h3]:text-zinc-800 dark:[&_h3]:text-zinc-100",
  "[&_p]:my-2.5 [&_p]:leading-relaxed",
  "[&_ul]:my-3 [&_ul]:pl-5 [&_ul]:list-disc [&_ul]:space-y-1",
  "[&_li]:leading-relaxed",
  "[&_blockquote]:my-3 [&_blockquote]:border-l-3 [&_blockquote]:border-zinc-300 [&_blockquote]:pl-4 [&_blockquote]:italic [&_blockquote]:text-zinc-500",
  "[&_hr]:my-6 [&_hr]:border-zinc-200 dark:[&_hr]:border-zinc-700",
  "[&_strong]:font-semibold [&_strong]:text-zinc-800 dark:[&_strong]:text-zinc-200",
  "[&_mark]:rounded [&_mark]:bg-yellow-200/70 [&_mark]:px-1 [&_mark]:py-0.5 [&_mark]:text-zinc-800",
  "dark:[&_mark]:bg-yellow-500/30 dark:[&_mark]:text-yellow-100",
  "[&_u]:underline [&_u]:decoration-2 [&_u]:underline-offset-2",
  "[&_.katex-display]:my-4 [&_.katex-display]:overflow-x-auto [&_.katex-display]:py-1",
  "[&_.katex]:text-[1em]"
);

// Shared ReactMarkdown components config (stable reference)
const markdownComponents = {
  code({ className, children, ...props }: Record<string, unknown> & { className?: string; children?: React.ReactNode }) {
    const match = /language-(\w+)/.exec(className || "");
    if (match) {
      const code = String(children).replace(/\n$/, "");

      // Mermaid diagrams → render as live SVG instead of a code block
      if (match[1] === "mermaid") {
        return <MermaidRenderer code={code} />;
      }

      return <CodeBlock language={match[1]} code={code} />;
    }
    return (
      <code
        className="rounded bg-zinc-100 px-1.5 py-0.5 text-[0.9em] font-mono text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200"
        {...props}
      >
        {children}
      </code>
    );
  },

  pre({ children }: { children?: React.ReactNode }) {
    return <>{children}</>;
  },

  img({ src, alt }: { src?: string; alt?: string }) {
    if (!src) return null;
    return <WhiteboardImage src={src} alt={alt || ""} />;
  },

  // Prevent <p> > <div> hydration errors when images or other
  // block-level custom components end up inside a paragraph.
  p: SafeParagraph,

  table({ children }: { children?: React.ReactNode }) {
    return (
      <div className="my-4 overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-700">
        <table className="w-full border-collapse text-sm">{children}</table>
      </div>
    );
  },
  thead({ children }: { children?: React.ReactNode }) {
    return <thead className="bg-zinc-50 dark:bg-zinc-800/60">{children}</thead>;
  },
  th({ children }: { children?: React.ReactNode }) {
    return (
      <th className="border-b border-zinc-200 px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
        {children}
      </th>
    );
  },
  td({ children }: { children?: React.ReactNode }) {
    return (
      <td className="border-b border-zinc-100 px-4 py-2.5 text-zinc-700 dark:border-zinc-800 dark:text-zinc-300">
        {children}
      </td>
    );
  },
  tr({ children }: { children?: React.ReactNode }) {
    return (
      <tr className="transition-colors hover:bg-zinc-50/50 dark:hover:bg-zinc-800/30 last:[&_td]:border-b-0">
        {children}
      </tr>
    );
  },

  ol({ children }: { children?: React.ReactNode }) {
    return <StepList>{children}</StepList>;
  },

  ul({ children }: { children?: React.ReactNode }) {
    return (
      <ul className="my-3 space-y-1.5 pl-5 list-disc marker:text-zinc-400 dark:marker:text-zinc-500">
        {children}
      </ul>
    );
  },

  li({ children }: { children?: React.ReactNode }) {
    return <li className="leading-relaxed">{children}</li>;
  },

  mark({ children }: { children?: React.ReactNode }) {
    return (
      <mark className="rounded bg-yellow-200/70 px-1 py-0.5 text-zinc-800 dark:bg-yellow-500/30 dark:text-yellow-100">
        {children}
      </mark>
    );
  },
};

const remarkPlugins = [remarkMath, remarkGfm];
const rehypePlugins = [rehypeKatex, rehypeRaw];

function MarkdownBlock({ content }: { content: string }) {
  const processed = useMemo(() => preprocessMarkdown(content), [content]);

  return (
    <div className={markdownClassName}>
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypePlugins}
        components={markdownComponents}
      >
        {processed}
      </ReactMarkdown>
    </div>
  );
}

// -----------------------------------------------
// Main renderer
// -----------------------------------------------

interface UnifiedMarkdownRendererProps {
  content: string;
  showCursor?: boolean;
  inputs?: Record<string, string>;
  locked?: boolean;
  onInputChange?: (inputId: string, value: string) => void;
}

export function UnifiedMarkdownRenderer({
  content,
  showCursor,
  inputs = {},
  locked = false,
  onInputChange,
}: UnifiedMarkdownRendererProps) {
  // Split content into markdown segments and input segments
  const segments = useMemo(() => splitContentIntoSegments(content), [content]);
  const hasInputs = segments.some((s) => s.type === "input");

  // Fast path: no inputs — render as single markdown block (most common)
  if (!hasInputs) {
    return (
      <div>
        <MarkdownBlock content={content} />
        {showCursor && <BlinkingCursor />}
      </div>
    );
  }

  // Slow path: interleave markdown blocks and stable input fields
  return (
    <div>
      {segments.map((seg, i) => {
        if (seg.type === "markdown") {
          // Skip empty markdown segments
          if (!seg.content.trim()) return null;
          return <MarkdownBlock key={`md-${i}`} content={seg.content} />;
        }

        // Input segment — rendered outside ReactMarkdown, stable identity via inputId key
        return (
          <WhiteboardInputField
            key={`input-${seg.inputId}`}
            inputId={seg.inputId}
            placeholder={seg.placeholder}
            value={inputs[seg.inputId] || ""}
            locked={locked}
            onChange={(val) => onInputChange?.(seg.inputId, val)}
          />
        );
      })}
      {showCursor && <BlinkingCursor />}
    </div>
  );
}

function BlinkingCursor() {
  return (
    <span
      className="inline-block h-[1.1em] w-[2px] translate-y-[2px] rounded-full bg-blue-500 animate-pulse"
      aria-hidden
    />
  );
}