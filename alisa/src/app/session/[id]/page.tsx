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
  Whiteboard,
  CameraPreview,
} from "@/components/session";
import {
  X,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Upload,
  Trash2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { DocumentUploadStatus } from "@/hooks/useLiveSession.types";

const uploadStatusConfig: Record<
  NonNullable<DocumentUploadStatus>,
  { label: string; color: string }
> = {
  uploading: { label: "Uploading document...", color: "text-blue-500" },
  converting: { label: "Converting to text...", color: "text-blue-500" },
  indexing: { label: "Indexing for search...", color: "text-blue-500" },
  done: { label: "Document ready!", color: "text-emerald-500" },
  error: { label: "Upload failed", color: "text-red-500" },
};

export default function SessionPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();

  const session = useLiveSession();
  const sessionDataRef = useRef<SessionData | null>(null);
  const initRef = useRef(false);
  const [manualWhiteboard, setManualWhiteboard] = useState(false);
  const [mobileWBOpen, setMobileWBOpen] = useState(false);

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

  // --- File selected from inline upload button ---
  const handleFileSelected = useCallback(
    (file: File) => {
      session.uploadDocument(file);
    },
    [session]
  );

  const isUploadBusy =
    session.documentUploadStatus === "uploading" ||
    session.documentUploadStatus === "converting" ||
    session.documentUploadStatus === "indexing";

  // Whiteboard title with item count
  const whiteboardTitle =
    session.whiteboard.length > 0
      ? `Whiteboard (${session.whiteboard.length})`
      : "Whiteboard";

  return (
    <div className="relative flex h-dvh flex-col overflow-hidden bg-white dark:bg-zinc-950">
      {/* Header */}
      <SessionHeader status={session.status} onBack={handleBack} />

      {/* Document upload progress toast */}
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
            "flex flex-1 flex-col items-center justify-center gap-6 sm:gap-10 transition-all duration-500",
            whiteboardVisible && "sm:flex-none sm:w-1/3 sm:min-w-[280px]"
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

            {/* Inline upload button */}
            <InlineUploadButton
              visible={session.showUploadUI}
              message={session.uploadUIMessage}
              disabled={isUploadBusy}
              onFileSelected={handleFileSelected}
              onDismiss={session.dismissUploadUI}
            />
          </div>
        </div>

        {/* Desktop whiteboard */}
        {whiteboardVisible && (
          <div
            className={cn(
              "hidden sm:flex flex-1 flex-col border-l border-zinc-100 dark:border-zinc-800",
              "animate-in slide-in-from-right-5 duration-300"
            )}
          >
            <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-3 dark:border-zinc-800">
              <h2 className="text-sm font-medium">{whiteboardTitle}</h2>
              <div className="flex items-center gap-1">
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
            <div className="flex-1 overflow-auto p-4 sm:p-6">
              <Whiteboard
                items={session.whiteboard}
                onRemoveItem={session.removeWhiteboardItem}
                onInputChange={session.updateWhiteboardInput}
                onEditContent={session.editWhiteboardContent}
              />
            </div>
          </div>
        )}

        {/* Mobile whiteboard bottom sheet */}
        {mobileWBOpen && (
          <div className="absolute inset-0 z-30 flex flex-col sm:hidden">
            <div
              className="flex-1 bg-black/20 backdrop-blur-[2px]"
              onClick={handleCloseWhiteboard}
            />
            <div
              className="animate-in slide-in-from-bottom duration-300 rounded-t-2xl border-t border-zinc-200 bg-white shadow-xl dark:border-zinc-700 dark:bg-zinc-900"
              style={{ maxHeight: "70dvh" }}
            >
              <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-3 dark:border-zinc-800">
                <h2 className="text-sm font-medium">{whiteboardTitle}</h2>
                <div className="flex items-center gap-1">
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
              <div className="overflow-auto p-4 sm:p-5" style={{ maxHeight: "calc(70dvh - 49px)" }}>
                <Whiteboard
                  items={session.whiteboard}
                  onRemoveItem={session.removeWhiteboardItem}
                  onInputChange={session.updateWhiteboardInput}
                  onEditContent={session.editWhiteboardContent}
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Camera UI overlay */}
      {session.showCameraUI && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/30 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 sm:p-6 shadow-xl dark:bg-zinc-900">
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

// --- Inline upload button ---

function InlineUploadButton({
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
          <Upload className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
          Upload
          <input
            type="file"
            className="hidden"
            accept=".pdf,.docx,.txt,.md"
            disabled={disabled}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onFileSelected(file);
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