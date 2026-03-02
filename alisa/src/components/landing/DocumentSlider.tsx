"use client";

import { Plus, Loader2 } from "lucide-react";
import { DocumentCard, type DocumentItem } from "./DocumentCard";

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
      className="rounded-3xl"
      style={{ padding: "27px", background: "#0000000f" }}
    >
      <div className="flex flex-wrap justify-center gap-3">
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