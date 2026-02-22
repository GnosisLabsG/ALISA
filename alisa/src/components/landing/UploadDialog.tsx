// src/components/landing/UploadDialog.tsx

"use client";

import { useCallback, useRef, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Upload, FileText, X, Loader2, CheckCircle2 } from "lucide-react";
import { cn } from "@/lib/utils";

interface UploadDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onFileUploaded: (file: File) => void;
  isUploading: boolean;
  uploadProgress?: string;
}

const ACCEPTED_TYPES = {
  "application/pdf": ".pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  "text/plain": ".txt",
  "text/markdown": ".md",
};

const MAX_SIZE_MB = 50;

export function UploadDialog({
  open,
  onOpenChange,
  onFileUploaded,
  isUploading,
  uploadProgress,
}: UploadDialogProps) {
  const [dragActive, setDragActive] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const validateFile = useCallback((file: File): string | null => {
    if (!Object.keys(ACCEPTED_TYPES).includes(file.type)) {
      return "Unsupported file type. Please upload PDF, DOCX, TXT, or MD files.";
    }
    if (file.size > MAX_SIZE_MB * 1024 * 1024) {
      return `File too large. Maximum size is ${MAX_SIZE_MB}MB.`;
    }
    return null;
  }, []);

  const handleFile = useCallback(
    (file: File) => {
      const err = validateFile(file);
      if (err) {
        setError(err);
        return;
      }
      setError(null);
      setSelectedFile(file);
    },
    [validateFile]
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragActive(false);
      const file = e.dataTransfer.files[0];
      if (file) handleFile(file);
    },
    [handleFile]
  );

  const handleUpload = useCallback(() => {
    if (!selectedFile) return;
    onFileUploaded(selectedFile);
  }, [selectedFile, onFileUploaded]);

  const reset = useCallback(() => {
    setSelectedFile(null);
    setError(null);
    if (inputRef.current) inputRef.current.value = "";
  }, []);

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!isUploading) {
          reset();
          onOpenChange(v);
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Upload Knowledge Base</DialogTitle>
          <DialogDescription>
            Upload a document for ALISA to study before your session.
          </DialogDescription>
        </DialogHeader>

        {/* Drop zone */}
        {!selectedFile && (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
            onClick={() => inputRef.current?.click()}
            className={cn(
              "flex cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed p-8 transition-all",
              dragActive
                ? "border-blue-500 bg-blue-50/50 dark:bg-blue-500/5"
                : "border-zinc-200 hover:border-zinc-300 dark:border-zinc-700"
            )}
          >
            <Upload className="h-8 w-8 text-zinc-400" />
            <div className="text-center">
              <p className="text-sm font-medium">
                Drop file here or click to browse
              </p>
              <p className="mt-1 text-xs text-zinc-400">
                PDF, DOCX, TXT, MD — up to {MAX_SIZE_MB}MB
              </p>
            </div>
          </div>
        )}

        {/* Selected file */}
        {selectedFile && (
          <div className="flex items-center gap-3 rounded-xl border border-zinc-200 p-4 dark:border-zinc-700">
            <div className="rounded-lg bg-blue-100 p-2 dark:bg-blue-500/10">
              <FileText className="h-5 w-5 text-blue-600" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">
                {selectedFile.name}
              </p>
              <p className="text-xs text-zinc-400">
                {(selectedFile.size / 1024 / 1024).toFixed(1)} MB
              </p>
            </div>
            {!isUploading && (
              <button onClick={reset} className="text-zinc-400 hover:text-zinc-600">
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        )}

        {/* Upload progress */}
        {isUploading && uploadProgress && (
          <div className="flex items-center gap-2 text-sm text-blue-600">
            <Loader2 className="h-4 w-4 animate-spin" />
            {uploadProgress}
          </div>
        )}

        {/* Error */}
        {error && <p className="text-sm text-red-500">{error}</p>}

        {/* Hidden input */}
        <input
          ref={inputRef}
          type="file"
          className="hidden"
          accept={Object.values(ACCEPTED_TYPES).join(",")}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) handleFile(file);
          }}
        />

        {/* Actions */}
        <div className="flex justify-end gap-2 pt-2">
          <Button
            variant="outline"
            onClick={() => {
              reset();
              onOpenChange(false);
            }}
            disabled={isUploading}
          >
            Cancel
          </Button>
          <Button
            onClick={handleUpload}
            disabled={!selectedFile || isUploading}
          >
            {isUploading ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Uploading...
              </>
            ) : (
              <>
                <Upload className="mr-2 h-4 w-4" />
                Upload
              </>
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}