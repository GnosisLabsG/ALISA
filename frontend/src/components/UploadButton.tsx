"use client";

import { useRef, useCallback } from "react";

interface UploadButtonProps {
  uploadType: "document" | "image" | "any";
  message: string;
  onImageUpload: (base64: string, mimeType: string) => void;
  onClose: () => void;
}

export function UploadButton({
  uploadType,
  message,
  onImageUpload,
  onClose,
}: UploadButtonProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  const accept =
    uploadType === "document"
      ? ".pdf,.docx,.doc,.txt,.md"
      : uploadType === "image"
      ? "image/*"
      : ".pdf,.docx,.doc,.txt,.md,image/*";

  const handleFile = useCallback(
    (file: File) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = reader.result as string;
        // Extract base64 data (remove data:mime;base64, prefix)
        const base64 = result.split(",")[1];
        onImageUpload(base64, file.type);
      };
      reader.readAsDataURL(file);
    },
    [onImageUpload]
  );

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleFile(file);
  };

  return (
    <div className="animate-fade-in flex flex-col items-center gap-3 p-4 bg-slate-800/60 backdrop-blur-sm rounded-2xl border border-slate-700/50">
      {message && (
        <p className="text-slate-300 text-sm text-center max-w-xs">{message}</p>
      )}

      <div className="flex gap-3">
        {/* File upload button */}
        <button
          onClick={() => fileRef.current?.click()}
          className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-500/20 
            border border-indigo-400/40 text-indigo-300 text-sm
            hover:bg-indigo-500/30 hover:border-indigo-400/60 transition-all"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" />
          </svg>
          Upload File
        </button>

        {/* Camera capture (for image/any type) */}
        {uploadType !== "document" && (
          <button
            onClick={() => cameraRef.current?.click()}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-purple-500/20 
              border border-purple-400/40 text-purple-300 text-sm
              hover:bg-purple-500/30 hover:border-purple-400/60 transition-all"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6.827 6.175A2.31 2.31 0 015.186 7.23c-.38.054-.757.112-1.134.175C2.999 7.58 2.25 8.507 2.25 9.574V18a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9.574c0-1.067-.75-1.994-1.802-2.169a47.865 47.865 0 00-1.134-.175 2.31 2.31 0 01-1.64-1.055l-.822-1.316a2.192 2.192 0 00-1.736-1.039 48.774 48.774 0 00-5.232 0 2.192 2.192 0 00-1.736 1.039l-.821 1.316z" />
              <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 12.75a4.5 4.5 0 11-9 0 4.5 4.5 0 019 0z" />
            </svg>
            Take Photo
          </button>
        )}

        {/* Close */}
        <button
          onClick={onClose}
          className="px-3 py-2.5 rounded-xl text-slate-500 hover:text-slate-300 transition-colors"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      {/* Hidden file inputs */}
      <input
        ref={fileRef}
        type="file"
        accept={accept}
        onChange={handleChange}
        className="hidden"
      />
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleChange}
        className="hidden"
      />
    </div>
  );
}