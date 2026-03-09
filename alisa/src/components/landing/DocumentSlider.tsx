// alisa/src/components/landing/DocumentSlider.tsx

"use client";

import { Plus, Loader2 } from "lucide-react";
import { DocumentCard, type DocumentItem } from "./DocumentCard";
import { cn } from "@/lib/utils";

interface DocumentSliderProps {
  documents: DocumentItem[];
  selectedIds: string[];
  onToggle: (id: string) => void;
  onUploadClick: () => void;
  disabled?: boolean;
  isUploading?: boolean;
  uploadProgress?: string;
  uploadFileName?: string;
}

export function DocumentSlider({
  documents,
  selectedIds,
  onToggle,
  onUploadClick,
  disabled,
  isUploading,
  uploadProgress,
  uploadFileName,
}: DocumentSliderProps) {
  return (
    <div
      className={cn(
        "rounded-2xl sm:rounded-3xl",
        // Tighter padding on mobile, roomy on desktop
        "p-3 sm:p-[27px]"
      )}
      style={{ background: "#0000000f" }}
    >
      {/* ===== MOBILE LAYOUT (< sm): horizontal scroll of compact chips ===== */}
      <div className="flex flex-col gap-2 sm:hidden">
        {/* Chip row — wraps on 2 rows max, scrollable if needed */}
        <div className="flex flex-wrap gap-2 justify-center">
          {documents.map((doc) => (
            <DocumentCard
              key={doc.id}
              document={doc}
              selected={selectedIds.includes(doc.id)}
              onToggle={onToggle}
            />
          ))}

          {/* Upload chip / uploading state */}
          {isUploading ? (
            <div className="flex h-11 items-center gap-2 rounded-full border border-white/30 bg-white/10 px-3 backdrop-blur-sm">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-500" />
              <span className="text-[11px] text-violet-600 animate-pulse whitespace-nowrap max-w-[100px] truncate">
                {uploadFileName}
              </span>
            </div>
          ) : (
            <button
              onClick={onUploadClick}
              disabled={disabled}
              className="flex h-11 items-center gap-1.5 rounded-full border-2 border-dashed border-zinc-400/30 bg-white/10 px-3.5 text-zinc-500 backdrop-blur-sm transition-all hover:border-violet-400/50 hover:bg-white/20 hover:text-violet-600 active:scale-[0.97] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              title="Upload document"
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="text-xs font-medium">Upload</span>
            </button>
          )}
        </div>

        {/* Upload progress text on mobile */}
        {isUploading && uploadProgress && (
          <p className="text-center text-[11px] text-violet-600 animate-pulse">
            {uploadProgress}
          </p>
        )}
      </div>

      {/* ===== DESKTOP LAYOUT (sm+): wrapped grid of full fog cards ===== */}
      <div className="hidden sm:flex sm:flex-wrap sm:justify-center sm:gap-3">
        {documents.map((doc) => (
          <DocumentCard
            key={doc.id}
            document={doc}
            selected={selectedIds.includes(doc.id)}
            onToggle={onToggle}
          />
        ))}

        {/* Upload card / uploading placeholder */}
        {isUploading ? (
          <div className="flex h-48 w-44 flex-col items-center justify-center gap-3 rounded-2xl border border-white/30 bg-white/10 px-3 backdrop-blur-sm">
            <Loader2 className="h-6 w-6 animate-spin text-violet-500" />
            <div className="text-center">
              <p className="text-xs font-medium text-zinc-700 line-clamp-1">
                {uploadFileName}
              </p>
              <p className="mt-1 text-[11px] text-violet-600 animate-pulse">
                {uploadProgress}
              </p>
            </div>
          </div>
        ) : (
          <button
            onClick={onUploadClick}
            disabled={disabled}
            className="flex h-48 w-44 flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-zinc-400/30 bg-white/10 text-zinc-500 backdrop-blur-sm transition-all hover:border-violet-400/50 hover:bg-white/20 hover:text-violet-600 hover:scale-[1.03] active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            title="Upload document"
          >
            <Plus className="h-6 w-6" />
            <span className="text-xs font-medium">Upload</span>
          </button>
        )}
      </div>
    </div>
  );
}