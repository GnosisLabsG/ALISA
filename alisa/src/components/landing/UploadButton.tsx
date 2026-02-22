// src/components/landing/UploadButton.tsx

"use client";

import { Upload } from "lucide-react";

interface UploadButtonProps {
  onClick: () => void;
  disabled?: boolean;
}

export function UploadButton({ onClick, disabled }: UploadButtonProps) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="group flex w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-zinc-200 px-4 py-3 text-sm text-zinc-500 transition-all hover:border-blue-400 hover:text-blue-500 hover:bg-blue-50/50 disabled:opacity-50 disabled:cursor-not-allowed dark:border-zinc-700 dark:hover:border-blue-500 dark:hover:bg-blue-500/5"
    >
      <Upload className="h-4 w-4 transition-transform group-hover:-translate-y-0.5" />
      Upload knowledge base
    </button>
  );
}