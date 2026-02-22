// src/components/landing/DocumentSelector.tsx

"use client";

import { useCallback } from "react";
import { DocumentCard, type DocumentItem } from "./DocumentCard";
import { UploadButton } from "./UploadButton";

interface DocumentSelectorProps {
  documents: DocumentItem[];
  selectedIds: string[];
  onSelectionChange: (ids: string[]) => void;
  onUploadClick: () => void;
  disabled?: boolean;
}

export function DocumentSelector({
  documents,
  selectedIds,
  onSelectionChange,
  onUploadClick,
  disabled,
}: DocumentSelectorProps) {
  const toggleDocument = useCallback(
    (id: string) => {
      if (disabled) return;
      onSelectionChange(
        selectedIds.includes(id)
          ? selectedIds.filter((d) => d !== id)
          : [...selectedIds, id]
      );
    },
    [selectedIds, onSelectionChange, disabled]
  );

  return (
    <div className="w-full max-w-2xl mx-auto">
      <div className="flex items-center justify-between mb-3">
        <p className="text-sm text-zinc-500">
          Select documents for your study session
          {selectedIds.length > 0 && (
            <span className="ml-1 text-blue-500 font-medium">
              ({selectedIds.length} selected)
            </span>
          )}
        </p>
        <button
          onClick={() => onSelectionChange([])}
          className="text-xs text-zinc-400 hover:text-zinc-600 transition-colors"
          disabled={disabled || selectedIds.length === 0}
        >
          Clear all
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
        {documents.map((doc) => (
          <DocumentCard
            key={doc.id}
            document={doc}
            selected={selectedIds.includes(doc.id)}
            onToggle={toggleDocument}
          />
        ))}
      </div>

      <UploadButton onClick={onUploadClick} disabled={disabled} />
    </div>
  );
}