// src/components/session/whiteboard/ImageRenderer.tsx

"use client";

import { useState } from "react";
import { ImageOff, ZoomIn, ZoomOut } from "lucide-react";
import { cn } from "@/lib/utils";

interface ImageRendererProps {
  content: string; // URL or could contain <image-link>...</image-link>
  title?: string;
}

/** Extract a clean URL from content (handles <image-link> wrapper). */
function extractUrl(content: string): string {
  const match = content.match(/<image-link>(.*?)<\/image-link>/);
  return (match ? match[1] : content).trim();
}

export function ImageRenderer({ content, title }: ImageRendererProps) {
  const url = extractUrl(content);
  const [status, setStatus] = useState<"loading" | "loaded" | "error">("loading");
  const [zoomed, setZoomed] = useState(false);

  return (
    <div className="space-y-3">
      {title && (
        <h3 className="text-base font-semibold text-zinc-800 dark:text-zinc-200">
          {title}
        </h3>
      )}

      <div className="relative">
        {/* Loading skeleton */}
        {status === "loading" && (
          <div className="flex h-48 items-center justify-center rounded-xl bg-zinc-100 dark:bg-zinc-800">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-zinc-300 border-t-blue-500" />
          </div>
        )}

        {/* Error state */}
        {status === "error" && (
          <div className="flex h-48 flex-col items-center justify-center gap-2 rounded-xl bg-zinc-100 dark:bg-zinc-800">
            <ImageOff className="h-8 w-8 text-zinc-400" />
            <p className="text-xs text-zinc-400">Failed to load image</p>
          </div>
        )}

        {/* Image */}
        <div
          className={cn(
            "overflow-hidden rounded-xl transition-all duration-300",
            zoomed ? "cursor-zoom-out" : "cursor-zoom-in",
            status !== "loaded" && "hidden"
          )}
          onClick={() => setZoomed((z) => !z)}
        >
          <img
            src={url}
            alt={title || "Document image"}
            onLoad={() => setStatus("loaded")}
            onError={() => setStatus("error")}
            className={cn(
              "w-full rounded-xl border border-zinc-200 object-contain transition-transform duration-300 dark:border-zinc-700",
              zoomed ? "max-h-none scale-100" : "max-h-[500px]"
            )}
          />
        </div>

        {/* Zoom hint */}
        {status === "loaded" && (
          <button
            onClick={() => setZoomed((z) => !z)}
            className="absolute bottom-2 right-2 rounded-lg bg-black/50 p-1.5 text-white backdrop-blur-sm transition-opacity hover:bg-black/70"
          >
            {zoomed ? <ZoomOut className="h-3.5 w-3.5" /> : <ZoomIn className="h-3.5 w-3.5" />}
          </button>
        )}
      </div>
    </div>
  );
}