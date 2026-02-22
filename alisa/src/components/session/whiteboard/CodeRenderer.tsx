// src/components/session/whiteboard/CodeRenderer.tsx

"use client";

import { useCallback, useState } from "react";
import { Check, Copy } from "lucide-react";

interface CodeRendererProps {
  content: string;
  title?: string;
}

/** Try to detect language from content or ```lang fences. */
function parseCode(raw: string): { language: string; code: string } {
  const fenceMatch = raw.match(/^```(\w+)?\n([\s\S]*?)```$/);
  if (fenceMatch) {
    return { language: fenceMatch[1] || "text", code: fenceMatch[2].trimEnd() };
  }
  return { language: detectLanguage(raw), code: raw.trim() };
}

function detectLanguage(code: string): string {
  if (/\bdef\b.*:|\bimport\b.*\bfrom\b|\bprint\(/.test(code)) return "python";
  if (/\bfunction\b|\bconst\b|\blet\b|\b=>\b/.test(code)) return "javascript";
  if (/\bpublic\s+class\b|\bSystem\.out/.test(code)) return "java";
  if (/<\/?[a-z][\s\S]*>/i.test(code)) return "html";
  if (/\{[\s\S]*:[\s\S]*[;}]/.test(code)) return "css";
  return "text";
}

export function CodeRenderer({ content, title }: CodeRendererProps) {
  const { language, code } = parseCode(content);
  const [copied, setCopied] = useState(false);

  const handleCopy = useCallback(() => {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [code]);

  return (
    <div className="space-y-3">
      {title && (
        <h3 className="text-base font-semibold text-zinc-800 dark:text-zinc-200">
          {title}
        </h3>
      )}
      <div className="overflow-hidden rounded-xl border border-zinc-700 bg-zinc-900">
        {/* Header bar */}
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

        {/* Code block */}
        <pre className="overflow-x-auto p-4 text-[13px] leading-relaxed">
          <code className="text-zinc-100">{code}</code>
        </pre>
      </div>
    </div>
  );
}