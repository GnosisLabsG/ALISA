// src/components/session/whiteboard/TextRenderer.tsx

"use client";

interface TextRendererProps {
  content: string;
  title?: string;
}

/**
 * Renders general text/markdown content on the whiteboard.
 * Handles basic markdown: bold, italic, headings, line breaks.
 */
export function TextRenderer({ content, title }: TextRendererProps) {
  const html = renderMarkdown(content);

  return (
    <div className="space-y-3">
      {title && (
        <h3 className="text-base font-semibold text-zinc-800 dark:text-zinc-200">
          {title}
        </h3>
      )}
      <div
        className={`
          prose prose-sm max-w-none dark:prose-invert
          prose-p:my-2 prose-p:leading-relaxed
          prose-headings:mt-4 prose-headings:mb-2
          prose-ul:my-2 prose-ol:my-2
          prose-li:my-0.5
          prose-strong:text-zinc-800 dark:prose-strong:text-zinc-200
          text-zinc-700 dark:text-zinc-300
        `}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  );
}

/** Lightweight markdown → HTML for common patterns. */
function renderMarkdown(md: string): string {
  let html = escapeHtml(md);

  // Headings: ### → h3, ## → h2, # → h1
  html = html.replace(/^### (.+)$/gm, "<h3>$1</h3>");
  html = html.replace(/^## (.+)$/gm, "<h2>$1</h2>");
  html = html.replace(/^# (.+)$/gm, "<h1>$1</h1>");

  // Bold: **text**
  html = html.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");

  // Italic: *text*
  html = html.replace(/\*(.+?)\*/g, "<em>$1</em>");

  // Unordered list items: - item
  html = html.replace(/^- (.+)$/gm, "<li>$1</li>");
  html = html.replace(/(<li>.*<\/li>\n?)+/g, "<ul>$&</ul>");

  // Ordered list items: 1. item
  html = html.replace(/^\d+\. (.+)$/gm, "<li>$1</li>");

  // Horizontal rules: ---
  html = html.replace(/^---$/gm, "<hr/>");

  // Paragraphs: double newlines
  html = html
    .split(/\n{2,}/)
    .map((block) => {
      const trimmed = block.trim();
      if (!trimmed) return "";
      // Don't wrap blocks that are already HTML elements
      if (/^<(h[1-6]|ul|ol|li|hr|blockquote)/i.test(trimmed)) return trimmed;
      return `<p>${trimmed}</p>`;
    })
    .join("\n");

  // Single newlines within paragraphs → <br>
  html = html.replace(/(?<!>)\n(?!<)/g, "<br/>");

  return html;
}

function escapeHtml(str: string): string {
  return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}