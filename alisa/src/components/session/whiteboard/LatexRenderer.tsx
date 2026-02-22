// src/components/session/whiteboard/LatexRenderer.tsx

"use client";

import { useMemo } from "react";
import katex from "katex";
import "katex/dist/katex.min.css";

interface LatexRendererProps {
  content: string;
  title?: string;
}

/**
 * Renders LaTeX content. Handles:
 * - Pure LaTeX strings (no delimiters)
 * - Mixed content with $$...$$ (display) and $...$ (inline) blocks
 */
export function LatexRenderer({ content, title }: LatexRendererProps) {
  const rendered = useMemo(() => parseAndRender(content), [content]);

  return (
    <div className="space-y-4">
      {title && (
        <h3 className="text-base font-semibold text-zinc-800 dark:text-zinc-200">
          {title}
        </h3>
      )}
      <div
        className="whiteboard-latex text-base leading-relaxed text-zinc-700 dark:text-zinc-300 [&_.katex-display]:my-4 [&_.katex-display]:overflow-x-auto [&_.katex-display]:py-2"
        dangerouslySetInnerHTML={{ __html: rendered }}
      />
    </div>
  );
}

/** Render a single LaTeX expression to HTML via KaTeX. */
function renderKatex(tex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(tex.trim(), {
      displayMode,
      throwOnError: false,
      trust: true,
      strict: false,
    });
  } catch {
    return `<code class="text-red-500">${escapeHtml(tex)}</code>`;
  }
}

/**
 * Parse content for LaTeX delimiters and render each block.
 * If no delimiters found, treat the entire string as display math.
 */
function parseAndRender(content: string): string {
  const hasDelimiters = /\$\$[\s\S]+?\$\$|\$[^$\n]+?\$/.test(content);

  if (!hasDelimiters) {
    // Pure LaTeX — render as display math
    return renderKatex(content, true);
  }

  // Mixed content — parse $$ (display) and $ (inline)
  // Split on $$...$$ first, then handle $ within text segments
  const parts: string[] = [];
  let remaining = content;

  while (remaining.length > 0) {
    // Check for display math $$...$$
    const displayMatch = remaining.match(/^\$\$([\s\S]+?)\$\$/);
    if (displayMatch) {
      parts.push(renderKatex(displayMatch[1], true));
      remaining = remaining.slice(displayMatch[0].length);
      continue;
    }

    // Check for inline math $...$
    const inlineMatch = remaining.match(/^\$([^$\n]+?)\$/);
    if (inlineMatch) {
      parts.push(renderKatex(inlineMatch[1], false));
      remaining = remaining.slice(inlineMatch[0].length);
      continue;
    }

    // Find next delimiter
    const nextDisplay = remaining.indexOf("$$");
    const nextInline = remaining.search(/\$[^$]/);
    let nextDelim = -1;

    if (nextDisplay >= 0 && nextInline >= 0) {
      nextDelim = Math.min(nextDisplay, nextInline);
    } else if (nextDisplay >= 0) {
      nextDelim = nextDisplay;
    } else if (nextInline >= 0) {
      nextDelim = nextInline;
    }

    if (nextDelim > 0) {
      // Plain text before next delimiter
      parts.push(escapeHtml(remaining.slice(0, nextDelim)));
      remaining = remaining.slice(nextDelim);
    } else {
      // No more delimiters — rest is plain text
      parts.push(escapeHtml(remaining));
      break;
    }
  }

  return parts.join("");
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\n/g, "<br/>");
}