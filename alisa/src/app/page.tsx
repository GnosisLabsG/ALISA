// alisa/src/app/page.tsx

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLiveSession } from "@/hooks";
import {
  DocumentSlider,
  StartButton,
  VantaFog,
  MicBlockedDialog,
  InfoButton,
  type DocumentItem,
  type StartButtonState,
} from "@/components/landing";
import {
  VoiceOrb,
  WhiteboardModal,
  DraggableOrb,
  DebugPanel,
  CameraPreview,
  CapabilitiesRing,
} from "@/components/session";
import {
  X,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Paperclip,
  PhoneOff,
  PanelRightOpen,
  PanelRightClose,
  Camera,
  CameraOff,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ATTACHMENT_ACCEPT } from "@/lib/constants";
import type { SessionData } from "@/lib/session/store";
import type { DocumentUploadStatus } from "@/hooks/useLiveSession.types";

// -----------------------------------------------
// Mock documents — replace with Supabase fetch
// -----------------------------------------------
const MOCK_DOCS: DocumentItem[] = [
  {
    id: "doc-1",
    name: "Calculus Fundamentals",
    description: "Limits, derivatives, and integrals",
    type: "pdf",
    category: "math",
    chunkCount: 42,
  },
  {
    id: "doc-2",
    name: "Biology 101",
    description: "Cell structure, genetics, evolution",
    type: "pdf",
    category: "science",
    chunkCount: 38,
  },
  {
    id: "doc-3",
    name: "World History Notes",
    description: "Ancient civilizations to modern era",
    type: "docx",
    category: "textbook",
    chunkCount: 55,
  },
  {
    id: "doc-4",
    name: "Python Programming",
    description: "Data types, functions, OOP",
    type: "md",
    category: "default",
    chunkCount: 30,
  },
];

function getFileType(name: string): DocumentItem["type"] {
  const ext = name.split(".").pop()?.toLowerCase();
  if (ext === "pdf") return "pdf";
  if (ext === "docx") return "docx";
  if (ext === "md") return "md";
  return "txt";
}

async function checkMicAccess(): Promise<
  { ok: true } | { ok: false; reason: string }
> {
  if (!navigator.mediaDevices?.getUserMedia) {
    return {
      ok: false,
      reason:
        "Your browser doesn't support microphone access. Please use Chrome, Firefox, or Safari.",
    };
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
    return { ok: true };
  } catch (err) {
    const e = err as DOMException;
    if (e.name === "NotAllowedError" || e.name === "PermissionDeniedError")
      return {
        ok: false,
        reason:
          "Microphone access was denied. Please allow it in your browser settings.",
      };
    if (e.name === "NotFoundError" || e.name === "DevicesNotFoundError")
      return {
        ok: false,
        reason:
          "No microphone detected. Please connect one and try again.",
      };
    return {
      ok: false,
      reason: "Could not access the microphone. Check your device settings.",
    };
  }
}

// -----------------------------------------------
// Upload toast config
// -----------------------------------------------
const uploadStatusCfg: Record<
  NonNullable<DocumentUploadStatus>,
  { label: string; color: string }
> = {
  uploading: { label: "Sending...", color: "text-blue-500" },
  converting: { label: "Converting to text...", color: "text-blue-500" },
  indexing: { label: "Indexing for search...", color: "text-blue-500" },
  done: { label: "Ready!", color: "text-emerald-500" },
  error: { label: "Failed", color: "text-red-500" },
};

// ==============================================
// Main Page
// ==============================================

export default function Page() {
  const session = useLiveSession();
  const fileInputRef = useRef<HTMLInputElement>(null);

  // --- Session identity ---
  const [sessionId, setSessionId] = useState(() => crypto.randomUUID());
  const namespace = `session-${sessionId}`;

  // --- Transition flag: true once user clicks start ---
  const [leaving, setLeaving] = useState(false);
  const wasConnectedRef = useRef(false);

  // --- Landing state ---
  const [documents, setDocuments] = useState<DocumentItem[]>(MOCK_DOCS);
  const [selectedDocs, setSelectedDocs] = useState<string[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState("");
  const [uploadFileName, setUploadFileName] = useState("");
  const [micDialogOpen, setMicDialogOpen] = useState(false);
  const [micDialogReason, setMicDialogReason] = useState("");

  // --- Session UI state ---
  const [wbOpen, setWbOpen] = useState(false);
  const prevWbCount = useRef(0);

  // --- Orb position tracking for CapabilitiesRing ---
  const orbRef = useRef<HTMLDivElement>(null);
  const [orbCenter, setOrbCenter] = useState<{ x: number; y: number } | null>(null);

  // --- Derived statuses ---
  const connected =
    session.status === "connected" || session.status === "reconnecting";
  const ended = session.status === "ended";
  const errored = session.status === "error";
  const connecting = leaving && !connected && !ended && !errored;

  const showCenterOrb = connected && !wbOpen;
  const showCapabilities = connected && !wbOpen && session.capabilitiesVisible && orbCenter !== null;

  // Track orb center position via ResizeObserver + resize listener
  useEffect(() => {
    const el = orbRef.current;
    if (!el || !connected) {
      setOrbCenter(null);
      return;
    }

    const update = () => {
      const rect = el.getBoundingClientRect();
      setOrbCenter({
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
      });
    };

    // Initial measurement
    update();

    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update);

    return () => {
      ro.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update);
    };
  }, [connected]);

  // Track if we were ever connected
  useEffect(() => {
    if (connected) wasConnectedRef.current = true;
  }, [connected]);

  // Connection failed before ever connecting → go back to landing
  useEffect(() => {
    if (errored && !wasConnectedRef.current) {
      setLeaving(false);
    }
  }, [errored]);

  // Auto-open whiteboard when AI adds items
  useEffect(() => {
    if (session.whiteboard.length > prevWbCount.current) {
      setWbOpen(true);
    }
    prevWbCount.current = session.whiteboard.length;
  }, [session.whiteboard.length]);

  // AI requested whiteboard hide
  useEffect(() => {
    if (session.whiteboardHideRequested) {
      setWbOpen(false);
      session.clearWhiteboardHideRequest();
    }
  }, [session.whiteboardHideRequested, session.clearWhiteboardHideRequest]);

  // AI requested whiteboard open
  useEffect(() => {
    if (session.whiteboardShowRequested) {
      setWbOpen(true);
      session.clearWhiteboardShowRequest();
    }
  }, [session.whiteboardShowRequested, session.clearWhiteboardShowRequest]);

  // When whiteboard opens while capabilities is showing, dismiss capabilities.
  // The whiteboard takes over the center area — capabilities ring would block it.
  // (Previously this was inverted: whiteboard was closed when capabilities was open,
  // which fought against AI tool calls that open the whiteboard.)
  useEffect(() => {
    if (session.capabilitiesVisible && wbOpen) {
      session.dismissCapabilities();
    }
  }, [session.capabilitiesVisible, wbOpen, session.dismissCapabilities]);

  // When the attachment UI becomes visible while capabilities is showing,
  // dismiss capabilities. The attachment button appears near the orb and
  // would be blocked by the capabilities ring backdrop.
  useEffect(() => {
    if (session.capabilitiesVisible && session.showAttachmentUI) {
      session.dismissCapabilities();
    }
  }, [session.capabilitiesVisible, session.showAttachmentUI, session.dismissCapabilities]);

  // --- Wrapper: toggle whiteboard AND notify AI ---
  const setWbOpenAndNotify = useCallback(
    (open: boolean) => {
      setWbOpen(open);
      if (connected) {
        session.notifyWhiteboardState(open);
      }
    },
    [connected, session]
  );

  // -----------------------------------------------
  // Landing handlers
  // -----------------------------------------------

  const toggleDoc = useCallback((id: string) => {
    setSelectedDocs((p) =>
      p.includes(id) ? p.filter((d) => d !== id) : [...p, id]
    );
  }, []);

  const handleFileChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      e.target.value = "";

      setIsUploading(true);
      setUploadProgress("Uploading...");
      setUploadFileName(file.name);

      try {
        const fd = new FormData();
        fd.append("file", file);
        fd.append("sessionId", sessionId);
        fd.append("namespace", namespace);

        const t1 = setTimeout(
          () => setUploadProgress("Converting to text..."),
          2000
        );
        const t2 = setTimeout(
          () => setUploadProgress("Indexing for search..."),
          12000
        );

        const res = await fetch("/api/documents/upload", {
          method: "POST",
          body: fd,
        });
        clearTimeout(t1);
        clearTimeout(t2);

        if (!res.ok) {
          const d = await res.json();
          throw new Error(d.error || "Upload failed");
        }

        const result = await res.json();
        setDocuments((p) => [
          {
            id: result.documentId,
            name: result.title || result.fileName,
            description: `${result.chunkCount} sections indexed`,
            type: getFileType(result.fileName),
            category: "default",
            chunkCount: result.chunkCount,
          },
          ...p,
        ]);
        setSelectedDocs((p) => [result.documentId, ...p]);
        setUploadProgress("");
      } catch (err) {
        console.error("Upload failed:", err);
        setUploadProgress(
          err instanceof Error ? err.message : "Upload failed"
        );
        await new Promise((r) => setTimeout(r, 3000));
        setUploadProgress("");
      } finally {
        setIsUploading(false);
        setUploadFileName("");
      }
    },
    [sessionId, namespace]
  );

  // -----------------------------------------------
  // Start session
  // -----------------------------------------------

  const handleStart = useCallback(async () => {
    const mic = await checkMicAccess();
    if (!mic.ok) {
      setMicDialogReason(mic.reason);
      setMicDialogOpen(true);
      return;
    }

    setLeaving(true);

    try {
      const res = await fetch("/api/session/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          documentIds: selectedDocs,
          sourceNamespace: namespace,
          voice: "Kore",
        }),
      });

      if (!res.ok) throw new Error("Failed to start session");
      const data = await res.json();

      await session.connectWithData({
        ...data,
        sourceNamespace: namespace,
      } as SessionData);
    } catch (err) {
      console.error("Start session failed:", err);
      setLeaving(false);
    }
  }, [selectedDocs, sessionId, namespace, session]);

  // -----------------------------------------------
  // End / Reset / Retry
  // -----------------------------------------------

  const handleEnd = useCallback(() => {
    session.endSession();
    setWbOpen(false);
    setTimeout(() => {
      setLeaving(false);
      wasConnectedRef.current = false;
      prevWbCount.current = 0;
      setSessionId(crypto.randomUUID());
    }, 300);
  }, [session]);

  const handleReset = useCallback(() => {
    setLeaving(false);
    setWbOpen(false);
    wasConnectedRef.current = false;
    prevWbCount.current = 0;
    setSessionId(crypto.randomUUID());
  }, []);

  const handleRetry = useCallback(async () => {
    setLeaving(true);
    try {
      const res = await fetch("/api/session/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          documentIds: selectedDocs,
          sourceNamespace: namespace,
          voice: "Kore",
        }),
      });
      if (!res.ok) throw new Error("Failed to start session");
      const data = await res.json();
      await session.connectWithData({
        ...data,
        sourceNamespace: namespace,
      } as SessionData);
    } catch {
      setLeaving(false);
    }
  }, [sessionId, selectedDocs, namespace, session]);

  // -----------------------------------------------
  // Session attachment handler
  // -----------------------------------------------

  const handleSessionFile = useCallback(
    (file: File) => session.handleAttachment(file),
    [session]
  );

  const isAttachmentBusy =
    session.documentUploadStatus === "uploading" ||
    session.documentUploadStatus === "converting" ||
    session.documentUploadStatus === "indexing";

  // --- Derived UI ---
  const btnState: StartButtonState = connecting ? "starting" : "idle";

  return (
    /*
     * overflow:clip (NOT overflow-hidden) prevents scrollIntoView
     * inside the whiteboard from shifting the entire page layout.
     */
    <div className="relative flex min-h-dvh flex-col" style={{ overflow: "clip" }}>
      <VantaFog />

      {/* ====== LANDING LAYOUT — flex column that flows naturally ====== */}
      <div
        className={cn(
          "relative z-10 flex flex-1 flex-col items-center",
          connected && "justify-center"
        )}
      >
        {/* ====== HEADING ====== */}
        <div
          className={cn(
            "shrink-0 px-4 text-center",
            "pt-[max(1.5rem,8dvh)] pb-4 sm:pt-[max(3rem,12dvh)] sm:pb-8",
            "transition-all duration-500 ease-out",
            leaving && "opacity-0 -translate-y-8 pointer-events-none"
          )}
        >
          <h1 className="text-2xl font-bold tracking-tight text-zinc-800 sm:text-4xl md:text-5xl">
            Learn by talking
          </h1>
          <p className="mt-1.5 sm:mt-3 max-w-[260px] sm:max-w-md mx-auto text-xs sm:text-base text-zinc-500">
            Start a voice conversation with your AI learning companion
          </p>
        </div>

        {/* ====== CENTER — StartButton ↔ VoiceOrb crossfade ====== */}
        <div
          className={cn(
            "flex flex-1 flex-col items-center justify-center shrink-0",
            "min-h-[180px] sm:min-h-[240px]",
            "transition-opacity duration-300",
            wbOpen && connected && "opacity-0 pointer-events-none"
          )}
        >
          <div className="grid place-items-center [&>*]:col-start-1 [&>*]:row-start-1">
            <div
              className={cn(
                "transition-all duration-500",
                connected && "opacity-0 scale-90 pointer-events-none"
              )}
            >
              <StartButton
                state={btnState}
                onClick={handleStart}
                disabled={isUploading || leaving}
              />
            </div>

            {/* Orb wrapper — ref used to track center position for CapabilitiesRing */}
            <div
              ref={orbRef}
              className={cn(
                "transition-all duration-500",
                !connected && "opacity-0 scale-90 pointer-events-none"
              )}
            >
              <VoiceOrb
                aiState={session.aiState}
                micLevel={session.micLevel}
              />
            </div>
          </div>

          {/* Session controls — hidden when capabilities ring is visible */}
          <div
            className={cn(
              "mt-10 sm:mt-13 flex flex-col items-center gap-3 sm:gap-4",
              "transition-all duration-300 delay-150",
              showCenterOrb && !showCapabilities
                ? "opacity-100 translate-y-0"
                : "opacity-0 translate-y-4 pointer-events-none"
            )}
          >
            <div className="flex items-center gap-3">
              <button
                onClick={handleEnd}
                className="flex h-12 w-12 sm:h-14 sm:w-14 items-center justify-center rounded-full bg-red-500 text-white shadow-lg transition-all hover:bg-red-600 active:scale-95"
                title="End session"
              >
                <PhoneOff className="h-5 w-5" />
              </button>

              <button
                onClick={() => setWbOpenAndNotify(!wbOpen)}
                className={cn(
                  "flex h-12 w-12 sm:h-14 sm:w-14 items-center justify-center rounded-full border transition-all",
                  wbOpen
                    ? "border-violet-300 bg-violet-50 text-violet-600"
                    : "border-white/40 bg-white/20 text-zinc-600 backdrop-blur-sm hover:bg-white/40"
                )}
                title={wbOpen ? "Hide whiteboard" : "Show whiteboard"}
              >
                {wbOpen ? (
                  <PanelRightClose className="h-5 w-5" />
                ) : (
                  <PanelRightOpen className="h-5 w-5" />
                )}
              </button>

              <button
                onClick={() => session.toggleCamera()}
                className={cn(
                  "flex h-12 w-12 sm:h-14 sm:w-14 items-center justify-center rounded-full border transition-all",
                  session.cameraActive
                    ? "border-violet-300 bg-violet-50 text-violet-600"
                    : "border-white/40 bg-white/20 text-zinc-600 backdrop-blur-sm hover:bg-white/40"
                )}
                title={session.cameraActive ? "Turn off camera" : "Turn on camera"}
              >
                {session.cameraActive ? (
                  <CameraOff className="h-5 w-5" />
                ) : (
                  <Camera className="h-5 w-5" />
                )}
              </button>
            </div>

            <InlineAttachmentButton
              visible={session.showAttachmentUI}
              message={session.attachmentUIMessage}
              disabled={isAttachmentBusy}
              onFileSelected={handleSessionFile}
              onDismiss={session.dismissAttachmentUI}
            />
          </div>
        </div>

        {/* ====== STUDY MATERIALS ====== */}
        <div
          className={cn(
            "shrink-0 w-full",
            "flex flex-col items-center gap-2 sm:gap-5",
            "px-3 sm:px-6 pb-3 sm:pb-10 pt-4 sm:pt-0",
            "transition-all duration-500 ease-out",
            leaving && "translate-y-full opacity-0 pointer-events-none"
          )}
        >
          <div className="flex w-full max-w-md items-center gap-4">
            <div className="h-px flex-1 bg-zinc-700/30" />
            <span className="text-[10px] sm:text-xs font-medium uppercase tracking-wider text-zinc-700">
              Study Materials
            </span>
            <div className="h-px flex-1 bg-zinc-700/30" />
          </div>

          <DocumentSlider
            documents={documents}
            selectedIds={selectedDocs}
            onToggle={toggleDoc}
            onUploadClick={() => fileInputRef.current?.click()}
            disabled={isUploading}
            isUploading={isUploading}
            uploadProgress={uploadProgress}
            uploadFileName={uploadFileName}
          />
        </div>
      </div>

      {/* ====== CAPABILITIES SHOWCASE (positioned at orb center) ====== */}
      {showCapabilities && orbCenter && (
        <CapabilitiesRing
          orbCenter={orbCenter}
          onDismiss={session.dismissCapabilities}
          onOpenWhiteboard={() => {
            session.dismissCapabilities();
            setWbOpenAndNotify(true);
          }}
          onToggleCamera={() => {
            session.dismissCapabilities();
            session.toggleCamera();
          }}
        />
      )}

      {/* ====== WHITEBOARD MODAL ====== */}
      {connected && (
        <div className={cn(!wbOpen && "hidden")}>
          <WhiteboardModal
            items={session.whiteboard}
            onRemoveItem={session.removeWhiteboardItem}
            onClear={session.clearWhiteboard}
            onClose={() => setWbOpenAndNotify(false)}
            onInputChange={session.updateWhiteboardInput}
            onEditContent={session.editWhiteboardContent}
            onCanvasReady={(handle) => {
              session.setCanvasHandle(handle);
            }}
            onDrawingActivity={session.onCanvasDrawingActivity}
          />
        </div>
      )}

      {/* ====== DRAGGABLE ORB (when whiteboard is open) ====== */}
      {connected && wbOpen && (
        <DraggableOrb
          aiState={session.aiState}
          micLevel={session.micLevel}
          onEnd={handleEnd}
          onCloseWhiteboard={() => setWbOpenAndNotify(false)}
          showAttachmentButton={session.showAttachmentUI}
          attachmentDisabled={isAttachmentBusy}
          onFileSelected={handleSessionFile}
          onDismissAttachment={session.dismissAttachmentUI}
          cameraActive={session.cameraActive}
          onToggleCamera={() => session.toggleCamera()}
        />
      )}

      {/* ====== CAMERA PREVIEW PIP ====== */}
      {connected && session.cameraActive && (
        <CameraPreview
          stream={session.cameraStream}
          position={wbOpen ? "top-left" : "top-right"}
          onClose={() => session.stopCamera()}
        />
      )}

      {/* ====== UPLOAD PROGRESS TOAST ====== */}
      {session.documentUploadStatus && (
        <UploadToast
          status={session.documentUploadStatus}
          error={session.documentUploadError}
          onDismiss={session.clearUploadStatus}
        />
      )}

      {/* ====== ERROR OVERLAY (mid-session disconnect) ====== */}
      {errored && wasConnectedRef.current && (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-white/80 backdrop-blur-sm px-6">
          <AlertCircle className="h-10 w-10 text-red-500" />
          <p className="max-w-xs text-center text-sm text-red-600">
            {session.error || "Connection lost"}
          </p>
          <div className="flex gap-2">
            <button
              onClick={handleReset}
              className="rounded-xl border border-zinc-200 px-5 py-2.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50"
            >
              Go back
            </button>
            <button
              onClick={handleRetry}
              className="rounded-xl bg-zinc-800 px-5 py-2.5 text-sm font-medium text-white hover:bg-zinc-900"
            >
              Try again
            </button>
          </div>
        </div>
      )}

      {/* ====== MIC BLOCKED DIALOG ====== */}
      <MicBlockedDialog
        open={micDialogOpen}
        onOpenChange={setMicDialogOpen}
        reason={micDialogReason}
      />

      {/* Hidden file input (landing uploads — documents only) */}
      <input
        ref={fileInputRef}
        type="file"
        className="hidden"
        accept=".pdf,.docx,.txt,.md"
        onChange={handleFileChange}
      />

      {/* ====== INFO BUTTON (landing only) ====== */}
      {!leaving && <InfoButton />}

      {/* ====== DEBUG PANEL (Ctrl+Shift+D or ?debug=1) ====== */}
      <DebugPanel logger={session.logger} />
    </div>
  );
}

// ==============================================
// Inline Attachment Button (unified: docs + images)
// ==============================================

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
      <div className="flex items-center gap-2 rounded-2xl border border-white/40 bg-white/70 px-3 sm:px-4 py-2.5 sm:py-3 shadow-lg backdrop-blur-sm">
        <p className="max-w-[120px] sm:max-w-[160px] text-[11px] sm:text-xs text-zinc-500">{message}</p>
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
              const f = e.target.files?.[0];
              if (f) onFileSelected(f);
              e.target.value = "";
            }}
          />
        </label>
        <button
          onClick={onDismiss}
          className="rounded-lg p-1 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-600"
          title="Dismiss"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

// ==============================================
// Upload Progress Toast
// ==============================================

function UploadToast({
  status,
  error,
  onDismiss,
}: {
  status: NonNullable<DocumentUploadStatus>;
  error: string | null;
  onDismiss: () => void;
}) {
  const cfg = uploadStatusCfg[status];
  const active =
    status === "uploading" ||
    status === "converting" ||
    status === "indexing";

  return (
    <div className="fixed left-1/2 top-14 z-40 -translate-x-1/2 animate-in fade-in slide-in-from-top-2 duration-200 px-4 w-full max-w-sm sm:w-auto sm:max-w-none sm:px-0">
      <div className="flex items-center gap-2.5 rounded-xl border border-white/40 bg-white/80 px-3 sm:px-4 py-2 sm:py-2.5 shadow-lg backdrop-blur-sm">
        {active && (
          <Loader2 className="h-4 w-4 animate-spin text-blue-500" />
        )}
        {status === "done" && (
          <CheckCircle2 className="h-4 w-4 text-emerald-500" />
        )}
        {status === "error" && (
          <AlertCircle className="h-4 w-4 text-red-500" />
        )}
        <div className="flex flex-col">
          <span className={cn("text-xs sm:text-sm font-medium", cfg.color)}>
            {cfg.label}
          </span>
          {status === "error" && error && (
            <span className="text-[10px] sm:text-xs text-red-400">{error}</span>
          )}
        </div>
        {!active && (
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