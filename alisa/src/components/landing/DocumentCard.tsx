// src/components/landing/DocumentCard.tsx

"use client";

import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { FileText, BookOpen, FlaskConical, Calculator } from "lucide-react";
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

const typeColors: Record<string, string> = {
  pdf: "bg-red-500/10 text-red-600 border-red-500/20",
  docx: "bg-blue-500/10 text-blue-600 border-blue-500/20",
  txt: "bg-zinc-500/10 text-zinc-600 border-zinc-500/20",
  md: "bg-purple-500/10 text-purple-600 border-purple-500/20",
};

interface DocumentCardProps {
  document: DocumentItem;
  selected: boolean;
  onToggle: (id: string) => void;
}

export function DocumentCard({ document, selected, onToggle }: DocumentCardProps) {
  const Icon = categoryIcons[document.category] || categoryIcons.default;

  return (
    <Card
      role="button"
      tabIndex={0}
      onClick={() => onToggle(document.id)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onToggle(document.id);
        }
      }}
      className={cn(
        "relative cursor-pointer p-4 transition-all duration-200",
        "hover:shadow-md hover:border-zinc-300 dark:hover:border-zinc-600",
        selected && "ring-2 ring-blue-500 border-blue-500 bg-blue-500/5"
      )}
    >
      {/* Selection indicator */}
      <div
        className={cn(
          "absolute top-3 right-3 h-5 w-5 rounded-full border-2 transition-all",
          selected
            ? "border-blue-500 bg-blue-500"
            : "border-zinc-300 dark:border-zinc-600"
        )}
      >
        {selected && (
          <svg
            viewBox="0 0 16 16"
            fill="white"
            className="h-full w-full p-0.5"
          >
            <path d="M13.78 4.22a.75.75 0 0 1 0 1.06l-7.25 7.25a.75.75 0 0 1-1.06 0L2.22 9.28a.75.75 0 0 1 1.06-1.06L6 10.94l6.72-6.72a.75.75 0 0 1 1.06 0Z" />
          </svg>
        )}
      </div>

      <div className="flex items-start gap-3 pr-6">
        <div className="mt-0.5 rounded-lg bg-zinc-100 p-2 dark:bg-zinc-800">
          <Icon className="h-5 w-5 text-zinc-600 dark:text-zinc-400" />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-medium text-sm">{document.name}</h3>
          <p className="mt-0.5 text-xs text-zinc-500 line-clamp-2">
            {document.description}
          </p>
          <div className="mt-2 flex items-center gap-2">
            <Badge
              variant="outline"
              className={cn("text-[10px] uppercase", typeColors[document.type])}
            >
              {document.type}
            </Badge>
            {document.chunkCount && (
              <span className="text-[10px] text-zinc-400">
                {document.chunkCount} chunks
              </span>
            )}
          </div>
        </div>
      </div>
    </Card>
  );
}