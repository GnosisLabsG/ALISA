"use client";

import { useState } from "react";
import type { SessionStatus, Document } from "@/lib/types";

interface SessionLauncherProps {
  status: SessionStatus;
  onStartSession: (documentId?: string | null, namespace?: string | null) => void;
}

// TODO: Replace with real documents from your database
const SAMPLE_DOCUMENTS: Document[] = [
  // {
  //   id: "doc-calc-101",
  //   name: "Calculus 101",
  //   file_type: "pdf",
  //   status: "completed",
  //   namespace: "ns-user-123",
  // },
];

export function SessionLauncher({ status, onStartSession }: SessionLauncherProps) {
  const [selectedDoc, setSelectedDoc] = useState<string | null>(null);

  const isLoading = status === "preparing" || status === "connecting";

  const selectedDocument = SAMPLE_DOCUMENTS.find((d) => d.id === selectedDoc);

  const handleStart = () => {
    if (selectedDocument) {
      onStartSession(selectedDocument.id, selectedDocument.namespace);
    } else {
      onStartSession(null, null);
    }
  };

  const buttonLabel = {
    idle: "Start Session",
    preparing: "Preparing...",
    connecting: "Connecting...",
    active: "Session Active",
    error: "Retry",
  }[status];

  return (
    <div className="flex flex-col items-center justify-center min-h-screen px-4">
      {/* Logo / Title */}
      <div className="mb-12 text-center">
        <h1 className="text-5xl font-bold bg-gradient-to-r from-indigo-400 via-purple-400 to-pink-400 bg-clip-text text-transparent mb-3">
          ALISA
        </h1>
        <p className="text-slate-400 text-lg">AI Live Learning Companion</p>
      </div>

      {/* Start Button */}
      <button
        onClick={handleStart}
        disabled={isLoading}
        className={`
          relative w-48 h-48 rounded-full font-semibold text-lg
          transition-all duration-500 ease-out
          ${
            isLoading
              ? "bg-slate-800 border-2 border-indigo-400/30 text-slate-400 cursor-wait"
              : "bg-gradient-to-br from-indigo-500 to-purple-600 text-white hover:scale-105 hover:shadow-xl hover:shadow-indigo-500/20 active:scale-95 cursor-pointer"
          }
        `}
      >
        {/* Pulsing ring when loading */}
        {isLoading && (
          <div className="absolute inset-0 rounded-full border-2 border-indigo-400/40 animate-ping" />
        )}
        <span className="relative z-10">{buttonLabel}</span>
      </button>

      {/* Document selector */}
      {SAMPLE_DOCUMENTS.length > 0 && (
        <div className="mt-12 w-full max-w-md">
          <p className="text-slate-400 text-sm mb-4 text-center">
            Select a document (optional):
          </p>
          <div className="flex flex-wrap gap-3 justify-center">
            {SAMPLE_DOCUMENTS.map((doc) => (
              <button
                key={doc.id}
                onClick={() =>
                  setSelectedDoc(selectedDoc === doc.id ? null : doc.id)
                }
                disabled={isLoading || doc.status !== "completed"}
                className={`
                  px-4 py-3 rounded-xl text-sm transition-all duration-200
                  ${
                    selectedDoc === doc.id
                      ? "bg-indigo-500/20 border-2 border-indigo-400/60 text-indigo-300"
                      : "bg-slate-800/60 border border-slate-700/50 text-slate-300 hover:border-slate-500/50"
                  }
                  ${doc.status !== "completed" ? "opacity-40 cursor-not-allowed" : "cursor-pointer"}
                `}
              >
                <div className="flex items-center gap-2">
                  <span className="text-lg">
                    {doc.file_type === "pdf" ? "📄" : "📝"}
                  </span>
                  <span>{doc.name}</span>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Hint text */}
      <p className="mt-8 text-slate-500 text-sm text-center max-w-sm">
        Start a session to talk with ALISA. You can upload documents anytime during the conversation.
      </p>
    </div>
  );
}