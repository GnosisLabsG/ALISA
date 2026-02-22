// src/app/session/[id]/page.tsx

"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { useParams, useRouter } from "next/navigation";
import { useLiveSession } from "@/hooks";
import { consumePendingSession, type SessionData } from "@/lib/session";
import {
  VoiceOrb,
  SessionControls,
  SessionHeader,
  SessionOverlay,
} from "@/components/session";
import { cn } from "@/lib/utils";

export default function SessionPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();

  const session = useLiveSession();
  const sessionDataRef = useRef<SessionData | null>(null);
  const [initialized, setInitialized] = useState(false);
  const [manualWhiteboard, setManualWhiteboard] = useState(false);

  // --- Consume pending session data and connect ---
  useEffect(() => {
    if (initialized) return;

    const data = consumePendingSession();
    if (!data || data.sessionId !== id) {
      router.replace("/");
      return;
    }

    sessionDataRef.current = data;
    setInitialized(true);
    session.connectWithData(data);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, initialized, router]);

  // --- Whiteboard visibility ---
  const whiteboardVisible = session.whiteboard !== null || manualWhiteboard;

  const handleToggleWhiteboard = useCallback(() => {
    if (session.whiteboard) {
      session.dismissWhiteboard();
      setManualWhiteboard(false);
    } else {
      setManualWhiteboard((v) => !v);
    }
  }, [session]);

  // --- End session ---
  const handleEnd = useCallback(() => {
    session.endSession();
  }, [session]);

  const handleBack = useCallback(() => {
    session.endSession();
    router.push("/");
  }, [session, router]);

  // --- Retry on error ---
  const handleRetry = useCallback(() => {
    const data = sessionDataRef.current;
    if (!data) {
      router.replace("/");
      return;
    }
    session.connectWithData(data);
  }, [session, router]);

  // --- Upload trigger from controls ---
  const handleUploadFromControls = useCallback(() => {
    // Tell Gemini the user wants to upload
    session.sendText("I want to upload a document.");
  }, [session]);

  return (
    <div className="relative flex h-dvh flex-col overflow-hidden bg-white dark:bg-zinc-950">
      {/* Header */}
      <SessionHeader status={session.status} onBack={handleBack} />

      {/* Main content area */}
      <div className="relative flex flex-1 overflow-hidden">
        {/* Voice area — centers when no whiteboard, shifts left when whiteboard shows */}
        <div
          className={cn(
            "flex flex-1 flex-col items-center justify-center gap-10 transition-all duration-500",
            whiteboardVisible && "sm:flex-none sm:w-1/3 sm:min-w-[280px]"
          )}
        >
          <VoiceOrb
            aiState={session.aiState}
            micLevel={session.micLevel}
            compact={whiteboardVisible}
          />

          <SessionControls
            onEnd={handleEnd}
            onUpload={handleUploadFromControls}
            whiteboardVisible={whiteboardVisible}
            onToggleWhiteboard={handleToggleWhiteboard}
          />
        </div>

        {/* Whiteboard area — slides in from right */}
        {whiteboardVisible && (
          <div
            className={cn(
              "hidden sm:flex flex-1 flex-col border-l border-zinc-100 dark:border-zinc-800",
              "animate-in slide-in-from-right-5 duration-300"
            )}
          >
            <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-3 dark:border-zinc-800">
              <h2 className="text-sm font-medium">
                {session.whiteboard?.title || "Whiteboard"}
              </h2>
              <button
                onClick={() => {
                  session.dismissWhiteboard();
                  setManualWhiteboard(false);
                }}
                className="text-xs text-zinc-400 hover:text-zinc-600"
              >
                Close
              </button>
            </div>

            <div className="flex-1 overflow-auto p-6">
              {session.whiteboard ? (
                <WhiteboardPreview content={session.whiteboard} />
              ) : (
                <div className="flex h-full items-center justify-center text-sm text-zinc-400">
                  ALISA will show content here when explaining visually
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Upload UI overlay — triggered by AI */}
      {session.showUploadUI && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/30 backdrop-blur-sm">
          <div className="mx-4 w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl dark:bg-zinc-900">
            <p className="mb-4 text-sm text-zinc-600 dark:text-zinc-400">
              {session.uploadUIMessage}
            </p>
            <div className="flex gap-2">
              <button
                onClick={session.dismissUploadUI}
                className="flex-1 rounded-lg border border-zinc-200 px-4 py-2 text-sm hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-800"
              >
                Cancel
              </button>
              <label className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg bg-blue-500 px-4 py-2 text-sm text-white hover:bg-blue-600">
                Choose file
                <input
                  type="file"
                  className="hidden"
                  accept=".pdf,.docx,.txt,.md"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      // TODO: Process file through Modal pipeline (Step 9)
                      session.onDocumentUploaded(
                        `Uploaded ${file.name}`
                      );
                    }
                  }}
                />
              </label>
            </div>
          </div>
        </div>
      )}

      {/* Camera UI overlay — triggered by AI */}
      {session.showCameraUI && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/30 backdrop-blur-sm">
          <div className="mx-4 w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl dark:bg-zinc-900">
            <p className="mb-4 text-sm text-zinc-600 dark:text-zinc-400">
              {session.cameraUIMessage}
            </p>
            <div className="flex gap-2">
              <button
                onClick={session.dismissCameraUI}
                className="flex-1 rounded-lg border border-zinc-200 px-4 py-2 text-sm hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-800"
              >
                Cancel
              </button>
              <label className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg bg-blue-500 px-4 py-2 text-sm text-white hover:bg-blue-600">
                Upload image
                <input
                  type="file"
                  className="hidden"
                  accept="image/*"
                  capture="environment"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = () => {
                      const base64 = (reader.result as string).split(",")[1];
                      session.onImageCaptured(base64, file.type);
                    };
                    reader.readAsDataURL(file);
                  }}
                />
              </label>
            </div>
          </div>
        </div>
      )}

      {/* Overlay for non-connected states */}
      <SessionOverlay
        status={session.status}
        error={session.error}
        onRetry={handleRetry}
        onBack={handleBack}
      />
    </div>
  );
}

// --- Whiteboard content preview (placeholder until Step 8) ---

function WhiteboardPreview({
  content,
}: {
  content: { contentType: string; content: string; title?: string };
}) {
  switch (content.contentType) {
    case "image":
      return (
        <img
          src={content.content}
          alt={content.title || "Document image"}
          className="max-w-full rounded-lg"
        />
      );
    case "table":
      return (
        <div
          className="overflow-auto text-sm [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-zinc-200 [&_td]:px-3 [&_td]:py-2 [&_th]:border [&_th]:border-zinc-200 [&_th]:bg-zinc-50 [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_th]:font-medium dark:[&_td]:border-zinc-700 dark:[&_th]:border-zinc-700 dark:[&_th]:bg-zinc-800"
          dangerouslySetInnerHTML={{ __html: content.content }}
        />
      );
    case "latex":
      // Placeholder — full KaTeX rendering in Step 8
      return (
        <div className="rounded-lg bg-zinc-50 p-6 font-mono text-sm dark:bg-zinc-900">
          {content.content}
        </div>
      );
    case "code":
      return (
        <pre className="overflow-auto rounded-lg bg-zinc-900 p-4 text-sm text-zinc-100">
          <code>{content.content}</code>
        </pre>
      );
    case "steps":
      return (
        <div className="prose prose-sm dark:prose-invert max-w-none">
          {content.content.split("\n").map((line, i) => (
            <p key={i}>{line}</p>
          ))}
        </div>
      );
    default:
      return <p className="text-sm text-zinc-500">{content.content}</p>;
  }
}