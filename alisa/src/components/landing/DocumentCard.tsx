// alisa/src/components/landing/DocumentCard.tsx

"use client";

import { FileText, BookOpen, FlaskConical, Calculator, Check } from "lucide-react";
import { cn } from "@/lib/utils";

export interface DocumentItem {
  id: string;
  name: string;
  description: string;
  type: "pdf" | "docx" | "txt" | "md";
  category: string;
  chunkCount?: number;
}

const categoryIcons: Record<string, React.ElementType> = {
  textbook: BookOpen,
  science: FlaskConical,
  math: Calculator,
  default: FileText,
};

// Each category gets a unique fog palette
const categoryFog: Record<string, { g1: string; g2: string; g3: string }> = {
  math: {
    g1: "rgba(196,181,253,0.7)",
    g2: "rgba(167,139,250,0.5)",
    g3: "rgba(221,214,254,0.6)",
  },
  science: {
    g1: "rgba(134,239,172,0.6)",
    g2: "rgba(74,222,128,0.4)",
    g3: "rgba(187,247,208,0.5)",
  },
  textbook: {
    g1: "rgba(253,186,116,0.6)",
    g2: "rgba(251,146,60,0.4)",
    g3: "rgba(254,215,170,0.5)",
  },
  default: {
    g1: "rgba(253,164,175,0.6)",
    g2: "rgba(244,114,182,0.4)",
    g3: "rgba(252,205,213,0.5)",
  },
};

interface DocumentCardProps {
  document: DocumentItem;
  selected: boolean;
  onToggle: (id: string) => void;
}

export function DocumentCard({ document, selected, onToggle }: DocumentCardProps) {
  const Icon = categoryIcons[document.category] || categoryIcons.default;
  const fog = categoryFog[document.category] || categoryFog.default;

  return (
    <>
      {/* ===== MOBILE: Compact chip — visible below sm ===== */}
      <button
        onClick={() => onToggle(document.id)}
        className={cn(
          "sm:hidden",
          "group relative flex items-center gap-2.5 rounded-full cursor-pointer",
          "h-11 px-3 pr-4",
          "overflow-hidden border transition-all duration-200",
          "active:scale-[0.97]",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50",
          selected
            ? "border-white/80 shadow-md ring-1 ring-white/50"
            : "border-white/30 shadow-sm"
        )}
      >
        {/* Mini fog background */}
        <div
          className="absolute inset-0"
          style={{
            background: `
              radial-gradient(circle at 20% 50%, ${fog.g1}, transparent 70%),
              radial-gradient(circle at 80% 50%, ${fog.g2}, transparent 65%)
            `,
          }}
        />
        <div className="absolute inset-0 bg-white/20 backdrop-blur-[1px]" />

        {/* Icon */}
        <div className="relative z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/30">
          <Icon className="h-3 w-3 text-white/90" />
        </div>

        {/* Name */}
        <span className="relative z-10 text-xs font-semibold text-white/95 whitespace-nowrap max-w-[120px] truncate">
          {document.name}
        </span>

        {/* Check */}
        <div
          className={cn(
            "relative z-10 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full transition-all ml-auto",
            selected ? "bg-white/90" : "border border-white/40 bg-white/10"
          )}
        >
          {selected && <Check className="h-2.5 w-2.5 text-violet-600" strokeWidth={3} />}
        </div>
      </button>

      {/* ===== DESKTOP: Full fog card — visible at sm+ ===== */}
      <button
        onClick={() => onToggle(document.id)}
        className={cn(
          "hidden sm:flex",
          "group relative flex-col gap-3 rounded-2xl p-4 text-left cursor-pointer",
          "h-48 w-44",
          "overflow-hidden border transition-all duration-300",
          "hover:scale-[1.03] hover:shadow-xl active:scale-[0.98]",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50",
          selected
            ? "border-white/80 shadow-lg ring-2 ring-white/60"
            : "border-white/30 shadow-md hover:border-white/50"
        )}
      >
        {/* Fog layer 1 */}
        <div
          className="absolute inset-0"
          style={{
            background: `
              radial-gradient(circle at 25% 35%, ${fog.g1}, transparent 65%),
              radial-gradient(circle at 75% 65%, ${fog.g2}, transparent 60%),
              radial-gradient(circle at 50% 50%, ${fog.g3}, transparent 70%)
            `,
            animation: "fogDrift 8s ease-in-out infinite alternate",
          }}
        />
        {/* Fog layer 2 */}
        <div
          className="absolute inset-0 opacity-70"
          style={{
            background: `
              radial-gradient(circle at 65% 25%, ${fog.g1}, transparent 55%),
              radial-gradient(circle at 35% 75%, ${fog.g2}, transparent 55%)
            `,
            animation: "fogDrift 6s ease-in-out infinite alternate-reverse",
          }}
        />
        {/* Frost */}
        <div className="absolute inset-0 bg-white/15 backdrop-blur-[2px]" />

        {/* Check */}
        <div
          className={cn(
            "absolute top-3 right-3 z-10 flex h-5 w-5 items-center justify-center rounded-full transition-all",
            selected ? "bg-white/90 shadow-sm" : "border border-white/40 bg-white/10"
          )}
        >
          {selected && <Check className="h-3 w-3 text-violet-600" strokeWidth={3} />}
        </div>

        {/* Icon */}
        <div className="relative z-10">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/25 backdrop-blur-sm">
            <Icon className="h-4 w-4 text-white/90" />
          </div>
        </div>

        {/* Text */}
        <div className="relative z-10 flex flex-1 flex-col gap-1">
          <p className="text-sm font-semibold leading-tight text-white/95 line-clamp-2">
            {document.name}
          </p>
          <p className="text-[11px] leading-snug text-white/60 line-clamp-2">
            {document.description}
          </p>
        </div>

        {/* Badge */}
        <div className="relative z-10 flex items-center gap-2">
          <span className="rounded-md bg-white/30 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-white/90 backdrop-blur-sm">
            {document.type}
          </span>
          {document.chunkCount && (
            <span className="text-[10px] text-white/50">
              {document.chunkCount} sections
            </span>
          )}
        </div>
      </button>
    </>
  );
}