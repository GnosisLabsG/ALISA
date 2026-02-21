"use client";

import { useEffect, useRef } from "react";
import type { WhiteboardElement } from "@/lib/types";

interface WhiteboardProps {
  title: string;
  elements: WhiteboardElement[];
}

// Simple LaTeX renderer using KaTeX (loaded via CDN in layout)
function LatexBlock({ content }: { content: string }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (ref.current && typeof window !== "undefined" && (window as any).katex) {
      try {
        (window as any).katex.render(content, ref.current, {
          displayMode: true,
          throwOnError: false,
        });
      } catch {
        ref.current.textContent = content;
      }
    }
  }, [content]);

  return (
    <div
      ref={ref}
      className="my-4 py-3 px-4 bg-slate-800/50 rounded-lg overflow-x-auto text-center"
    />
  );
}

function WhiteboardElementRenderer({ element }: { element: WhiteboardElement }) {
  switch (element.type) {
    case "heading":
      return (
        <h3 className="text-xl font-semibold text-white mt-6 mb-3">
          {element.content}
        </h3>
      );

    case "text":
      return (
        <p className="text-slate-300 leading-relaxed my-2">
          {element.content}
        </p>
      );

    case "latex":
      return <LatexBlock content={element.content} />;

    case "image":
      return (
        <div className="my-4 flex justify-center">
          <img
            src={element.content}
            alt="Document content"
            className="max-w-full max-h-80 rounded-lg border border-slate-700"
            loading="lazy"
          />
        </div>
      );

    case "table":
      return (
        <div
          className="my-4 overflow-x-auto rounded-lg border border-slate-700"
          dangerouslySetInnerHTML={{ __html: element.content }}
        />
      );

    case "step":
      return (
        <div className="flex gap-3 my-3 items-start">
          <span className="flex-shrink-0 w-7 h-7 rounded-full bg-indigo-500/20 border border-indigo-400/40 flex items-center justify-center text-sm font-medium text-indigo-300">
            {element.step_number ?? "•"}
          </span>
          <p className="text-slate-300 leading-relaxed pt-0.5">
            {element.content}
          </p>
        </div>
      );

    default:
      return null;
  }
}

export function Whiteboard({ title, elements }: WhiteboardProps) {
  const scrollRef = useRef<HTMLDivElement>(null);

  // Auto-scroll as new elements appear
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [elements]);

  return (
    <div className="flex flex-col h-full bg-slate-900/80 backdrop-blur-sm rounded-2xl border border-slate-700/50 overflow-hidden">
      {/* Header */}
      <div className="px-5 py-3 border-b border-slate-700/50 flex items-center gap-3">
        <div className="w-3 h-3 rounded-full bg-green-400/60" />
        <h2 className="text-slate-200 font-medium text-lg">
          {title || "Whiteboard"}
        </h2>
      </div>

      {/* Content */}
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-6 py-4 scroll-smooth"
      >
        {elements.map((el, i) => (
          <div
            key={i}
            className="animate-fade-in"
            style={{ animationDelay: `${i * 0.1}s` }}
          >
            <WhiteboardElementRenderer element={el} />
          </div>
        ))}

        {elements.length === 0 && (
          <div className="flex items-center justify-center h-full text-slate-500">
            Content will appear here...
          </div>
        )}
      </div>
    </div>
  );
}