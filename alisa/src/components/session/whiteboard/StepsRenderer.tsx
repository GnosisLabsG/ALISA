// src/components/session/whiteboard/StepsRenderer.tsx

"use client";

import { useMemo } from "react";
import katex from "katex";
import { cn } from "@/lib/utils";

interface StepsRendererProps {
  content: string;
  title?: string;
}

interface Step {
  label: string;
  body: string;
}

/** Parse markdown-style steps from content. */
function parseSteps(content: string): Step[] {
  const lines = content.split("\n").filter((l) => l.trim());
  const steps: Step[] = [];
  let current: Step | null = null;

  for (const line of lines) {
    // Match numbered steps: "1. ...", "Step 1: ...", "- ..."
    const match = line.match(
      /^\s*(?:(?:step\s*)?(\d+)[.:)\-]\s*|[-*]\s+)(.*)/i
    );
    if (match) {
      if (current) steps.push(current);
      current = { label: match[1] || `${steps.length + 1}`, body: match[2] };
    } else if (current) {
      // Continuation line
      current.body += " " + line.trim();
    } else {
      // First line without a step marker
      current = { label: `${steps.length + 1}`, body: line.trim() };
    }
  }
  if (current) steps.push(current);

  // Fallback: if nothing parsed, treat whole content as one step
  if (steps.length === 0) {
    steps.push({ label: "1", body: content.trim() });
  }

  return steps;
}

/** Render inline LaTeX ($...$) within step text. */
function renderInlineLatex(text: string): string {
  return text.replace(/\$([^$\n]+?)\$/g, (_, tex) => {
    try {
      return katex.renderToString(tex.trim(), {
        displayMode: false,
        throwOnError: false,
      });
    } catch {
      return `<code>${tex}</code>`;
    }
  });
}

export function StepsRenderer({ content, title }: StepsRendererProps) {
  const steps = useMemo(() => parseSteps(content), [content]);

  return (
    <div className="space-y-4">
      {title && (
        <h3 className="text-base font-semibold text-zinc-800 dark:text-zinc-200">
          {title}
        </h3>
      )}

      <div className="space-y-3">
        {steps.map((step, i) => (
          <div
            key={i}
            className={cn(
              "flex gap-3 rounded-xl border p-4 transition-all",
              "border-zinc-200 bg-zinc-50/50 dark:border-zinc-700/50 dark:bg-zinc-800/30"
            )}
          >
            {/* Step number */}
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-blue-500 text-xs font-bold text-white">
              {step.label}
            </div>

            {/* Step content */}
            <div
              className="min-w-0 flex-1 pt-0.5 text-sm leading-relaxed text-zinc-700 dark:text-zinc-300 [&_.katex]:text-[0.95em]"
              dangerouslySetInnerHTML={{
                __html: renderInlineLatex(step.body),
              }}
            />
          </div>
        ))}
      </div>
    </div>
  );
}