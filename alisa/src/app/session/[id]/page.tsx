// alisa/src/app/session/[id]/page.tsx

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
  CameraPreview,
} from "@/components/session";
import { InteractiveWhiteboard } from "@/components/session/whiteboard/InteractiveWhiteboard";
import {
  X,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Paperclip,
  Trash2,
  Pencil,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ATTACHMENT_ACCEPT } from "@/lib/constants";
import type { DocumentUploadStatus } from "@/hooks/useLiveSession.types";

const uploadStatusConfig: Record<
  NonNullable<DocumentUploadStatus>,
  { label: string; color: string }
> = {
  uploading: { label: "Sending...", color: "text-blue-500" },
  converting: { label: "Converting to text...", color: "text-blue-500" },
  indexing: { label: "Indexing for search...", color: "text-blue-500" },
  done: { label: "Ready!", color: "text-emerald-500" },
  error: { label: "Failed", color: "text-red-500" },
};

export default function SessionPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();

  const session = useLiveSession();
  const sessionDataRef = useRef<SessionData | null>(null);
  const initRef = useRef(false);
  const [manualWhiteboard, setManualWhiteboard] = useState(false);
  const [mobileWBOpen, setMobileWBOpen] = useState(false);
  const [canvasOpen, setCanvasOpen] = useState(false);

  // --- Consume pending session data and connect ---
  useEffect(() => {
    if (initRef.current) return;
    initRef.current = true;

    const data = consumePendingSession();
    if (!data || data.sessionId !== id) {
      router.replace("/");
      return;
    }

    sessionDataRef.current = data;
    session.connectWithData(data);
  }, [id, router, session]);

  // --- Derived ---
  const isConnected =
    session.status === "connected" || session.status === "reconnecting";
  const hasContent = session.whiteboard.length > 0;
  const whiteboardVisible = hasContent || manualWhiteboard;

  // Auto-open mobile sheet when AI adds content
  useEffect(() => {
    if (hasContent) {
      setMobileWBOpen(true);
    }
  }, [hasContent]);

  // AI requested whiteboard hide
  useEffect(() => {
    if (session.whiteboardHideRequested) {
      setManualWhiteboard(false);
      setMobileWBOpen(false);
      session.clearWhiteboardHideRequest();
    }
  }, [session.whiteboardHideRequested, session.clearWhiteboardHideRequest]);

  // AI requested whiteboard open
  useEffect(() => {
    if (session.whiteboardShowRequested) {
      setManualWhiteboard(true);
      setMobileWBOpen(true);
      session.clearWhiteboardShowRequest();
    }
  }, [session.whiteboardShowRequested, session.clearWhiteboardShowRequest]);

  // --- Whiteboard toggles (user-initiated → notify AI) ---

  const handleToggleWhiteboard = useCallback(() => {
    if (hasContent) {
      setManualWhiteboard(false);
      setMobileWBOpen(false);
      if (isConnected) session.notifyWhiteboardState(false);
    } else {
      const next = !manualWhiteboard;
      setManualWhiteboard(next);
      setMobileWBOpen(next);
      if (isConnected) session.notifyWhiteboardState(next);
    }
  }, [hasContent, manualWhiteboard, isConnected, session]);

  const handleCloseWhiteboard = useCallback(() => {
    setManualWhiteboard(false);
    setMobileWBOpen(false);
    if (isConnected) session.notifyWhiteboardState(false);
  }, [isConnected, session]);

  const handleClearWhiteboard = useCallback(() => {
    session.clearWhiteboard();
    setManualWhiteboard(false);
    setMobileWBOpen(false);
    if (isConnected) session.notifyWhiteboardState(false);
  }, [session, isConnected]);

  // --- End session ---
  const handleEnd = useCallback(() => {
    session.endSession();
  }, [session]);

  const handleBack = useCallback(() => {
    session.endSession();
    router.push("/");
  }, [session, router]);

  const handleRetry = useCallback(() => {
    const data = sessionDataRef.current;
    if (!data) {
      router.replace("/");
      return;
    }
    session.connectWithData(data);
  }, [session, router]);

  // --- File selected from inline attachment button ---
  const handleFileSelected = useCallback(
    (file: File) => {
      session.handleAttachment(file);
    },
    [session]
  );

  const isAttachmentBusy =
    session.documentUploadStatus === "uploading" ||
    session.documentUploadStatus === "converting" ||
    session.documentUploadStatus === "indexing";

  return (
    <div
      className="relative flex h-dvh flex-col bg-white dark:bg-zinc-950"
      style={{ overflow: "clip" }}
    >
      {/* Header */}
      <SessionHeader status={session.status} onBack={handleBack} />

      {/* Upload/attachment progress toast */}
      {session.documentUploadStatus && (
        <UploadProgressToast
          status={session.documentUploadStatus}
          error={session.documentUploadError}
          onDismiss={session.clearUploadStatus}
        />
      )}

      {/* Camera preview pip */}
      {isConnected && session.cameraActive && (
        <CameraPreview
          stream={session.cameraStream}
          position={whiteboardVisible ? "top-left" : "top-right"}
          onClose={() => session.stopCamera()}
        />
      )}

      {/* Main content area */}
      <div className="relative flex flex-1 overflow-hidden">
        {/* Voice area */}
        <div
          className={cn(
            "flex flex-col items-center justify-center gap-6 sm:gap-10 transition-all duration-500",
            whiteboardVisible
              ? "hidden sm:flex sm:flex-none sm:w-1/4 sm:min-w-[220px]"
              : "flex-1"
          )}
        >
          <VoiceOrb
            aiState={session.aiState}
            micLevel={session.micLevel}
            compact={whiteboardVisible}
          />

          <div className="flex flex-col items-center gap-3 sm:gap-4">
            <SessionControls
              onEnd={handleEnd}
              whiteboardVisible={whiteboardVisible}
              onToggleWhiteboard={handleToggleWhiteboard}
              cameraActive={session.cameraActive}
              onToggleCamera={() => session.toggleCamera()}
            />

            {/* Inline attachment button */}
            <InlineAttachmentButton
              visible={session.showAttachmentUI}
              message={session.attachmentUIMessage}
              disabled={isAttachmentBusy}
              onFileSelected={handleFileSelected}
              onDismiss={session.dismissAttachmentUI}
            />
          </div>
        </div>

        {/* ====== DESKTOP: Interactive Whiteboard (sm+) ====== */}
        {whiteboardVisible && (
          <div
            className={cn(
              "hidden sm:flex flex-1 flex-col border-l border-zinc-100 dark:border-zinc-800",
              "animate-in fade-in duration-300"
            )}
          >
            {/* Header bar */}
            <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-2.5 dark:border-zinc-800 shrink-0">
              <h2 className="text-sm font-medium">Whiteboard</h2>
              <div className="flex items-center gap-1">
                {/* Canvas toggle */}
                <button
                  onClick={() => setCanvasOpen((v) => !v)}
                  className={cn(
                    "rounded-md p-1 transition-colors",
                    canvasOpen
                      ? "bg-violet-50 text-violet-600 hover:bg-violet-100 dark:bg-violet-500/10 dark:hover:bg-violet-500/20"
                      : "text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600 dark:hover:bg-zinc-800"
                  )}
                  title={canvasOpen ? "Hide canvas" : "Open canvas"}
                >
                  <Pencil className="h-4 w-4" />
                </button>

                {session.whiteboard.length > 0 && (
                  <button
                    onClick={handleClearWhiteboard}
                    className="rounded-md p-1 text-zinc-400 transition-colors hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-500/10"
                    title="Clear all"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
                <button
                  onClick={handleCloseWhiteboard}
                  className="rounded-md p-1 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-600 dark:hover:bg-zinc-800"
                  title="Hide whiteboard"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Interactive whiteboard body */}
            <div className="flex-1 min-h-0" style={{ overflow: "clip" }}>
              <InteractiveWhiteboard
                items={session.whiteboard}
                canvasOpen={canvasOpen}
                onRemoveItem={session.removeWhiteboardItem}
                onInputChange={session.updateWhiteboardInput}
                onEditContent={session.editWhiteboardContent}
                onCanvasReady={(handle) => {
                  session.setCanvasHandle(handle);
                }}
                onDrawingActivity={session.onCanvasDrawingActivity}
              />
            </div>
          </div>
        )}

        {/* ====== MOBILE: Whiteboard bottom sheet ====== */}
        {mobileWBOpen && (
          <div className="absolute inset-0 z-30 flex flex-col sm:hidden">
            <div
              className="flex-1 bg-black/20 backdrop-blur-[2px]"
              onClick={handleCloseWhiteboard}
            />
            <div
              className="animate-in fade-in duration-300 rounded-t-2xl border-t border-zinc-200 bg-white shadow-xl dark:border-zinc-700 dark:bg-zinc-900"
              style={{ maxHeight: "80dvh" }}
            >
              {/* Sheet header */}
              <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-3 dark:border-zinc-800 shrink-0">
                <h2 className="text-sm font-medium">Whiteboard</h2>
                <div className="flex items-center gap-1">
                  {/* Canvas toggle */}
                  <button
                    onClick={() => setCanvasOpen((v) => !v)}
                    className={cn(
                      "rounded-md p-1 transition-colors",
                      canvasOpen
                        ? "bg-violet-50 text-violet-600 hover:bg-violet-100 dark:bg-violet-500/10"
                        : "text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600 dark:hover:bg-zinc-800"
                    )}
                    title={canvasOpen ? "Hide canvas" : "Open canvas"}
                  >
                    <Pencil className="h-4 w-4" />
                  </button>

                  {session.whiteboard.length > 0 && (
                    <button
                      onClick={handleClearWhiteboard}
                      className="rounded-md p-1 text-zinc-400 transition-colors hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-500/10"
                      title="Clear all"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                  <button
                    onClick={handleCloseWhiteboard}
                    className="rounded-md p-1 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-600 dark:hover:bg-zinc-800"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Sheet body */}
              <div
                style={{ height: "calc(80dvh - 49px)", overflow: "clip" }}
              >
                <InteractiveWhiteboard
                  items={session.whiteboard}
                  canvasOpen={canvasOpen}
                  onRemoveItem={session.removeWhiteboardItem}
                  onInputChange={session.updateWhiteboardInput}
                  onEditContent={session.editWhiteboardContent}
                  onCanvasReady={(handle) => {
                    session.setCanvasHandle(handle);
                  }}
                  onDrawingActivity={session.onCanvasDrawingActivity}
                />
              </div>
            </div>
          </div>
        )}
      </div>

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

// --- Inline attachment button ---

function InlineAttachmentButton({
  visible,
  message,
  disabled,
  onFileSelected,
  onDismiss,
}: {
  visible: boolean;
  message: string;
  disabled: boolean;
  onFileSelected: (file: File) => void;
  onDismiss: () => void;
}) {
  if (!visible) return null;

  return (
    <div className="animate-in fade-in slide-in-from-bottom-3 duration-300">
      <div className="flex items-center gap-2 rounded-2xl border border-zinc-200 bg-white px-3 sm:px-4 py-2.5 sm:py-3 shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
        <p className="text-[11px] sm:text-xs text-zinc-500 max-w-[120px] sm:max-w-[160px]">{message}</p>

        <label
          className={cn(
            "flex cursor-pointer items-center gap-1.5 sm:gap-2 rounded-xl bg-blue-500 px-3 sm:px-4 py-2 text-xs sm:text-sm font-medium text-white transition-colors hover:bg-blue-600",
            disabled && "pointer-events-none opacity-50"
          )}
        >
          <Paperclip className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
          Attach
          <input
            type="file"
            className="hidden"
            accept={ATTACHMENT_ACCEPT}
            disabled={disabled}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onFileSelected(file);
              e.target.value = "";
            }}
          />
        </label>

        <button
          onClick={onDismiss}
          className="rounded-lg p-1 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-600 dark:hover:bg-zinc-800"
          title="Dismiss"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

// --- Upload progress toast ---

function UploadProgressToast({
  status,
  error,
  onDismiss,
}: {
  status: NonNullable<DocumentUploadStatus>;
  error: string | null;
  onDismiss: () => void;
}) {
  const cfg = uploadStatusConfig[status];
  const isActive = status === "uploading" || status === "converting" || status === "indexing";

  return (
    <div className="absolute left-1/2 top-14 z-30 -translate-x-1/2 animate-in fade-in slide-in-from-top-2 duration-200 px-4 w-full max-w-sm sm:w-auto sm:max-w-none sm:px-0">
      <div className="flex items-center gap-2.5 rounded-xl border border-zinc-200 bg-white px-3 sm:px-4 py-2 sm:py-2.5 shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
        {isActive && <Loader2 className="h-4 w-4 animate-spin text-blue-500" />}
        {status === "done" && <CheckCircle2 className="h-4 w-4 text-emerald-500" />}
        {status === "error" && <AlertCircle className="h-4 w-4 text-red-500" />}
        <div className="flex flex-col">
          <span className={cn("text-xs sm:text-sm font-medium", cfg.color)}>{cfg.label}</span>
          {status === "error" && error && (
            <span className="text-[10px] sm:text-xs text-red-400">{error}</span>
          )}
        </div>
        {!isActive && (
          <button
            onClick={onDismiss}
            className="ml-2 rounded-md p-0.5 text-zinc-400 hover:text-zinc-600"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}