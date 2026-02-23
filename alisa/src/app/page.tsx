// src/app/page.tsx

"use client";

import { useCallback, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  DocumentSelector,
  StartButton,
  UploadDialog,
  VoiceSelector,
  type DocumentItem,
  type StartButtonState,
} from "@/components/landing";
import { MicBlockedDialog } from "@/components/landing/MicBlockedDialog";
import { setPendingSession } from "@/lib/session/store";

// -----------------------------------------------
// Mock documents — replace with Supabase fetch
// -----------------------------------------------
const INITIAL_DOCUMENTS: DocumentItem[] = [
  {
    id: "doc-1",
    name: "Calculus Fundamentals",
    description: "Limits, derivatives, and integrals for beginners",
    type: "pdf",
    category: "math",
    chunkCount: 42,
  },
  {
    id: "doc-2",
    name: "Biology 101",
    description: "Cell structure, genetics, and evolution basics",
    type: "pdf",
    category: "science",
    chunkCount: 38,
  },
  {
    id: "doc-3",
    name: "World History Notes",
    description: "Key events from ancient civilizations to modern era",
    type: "docx",
    category: "textbook",
    chunkCount: 55,
  },
  {
    id: "doc-4",
    name: "Python Programming Guide",
    description: "Data types, functions, OOP, and common patterns",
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

/**
 * Check if a microphone is available and accessible.
 * Returns { ok: true } or { ok: false, reason } with a user-friendly message.
 */
async function checkMicAccess(): Promise<
  { ok: true } | { ok: false; reason: string }
> {
  // 1. API not available (e.g. insecure context)
  if (!navigator.mediaDevices?.getUserMedia) {
    return {
      ok: false,
      reason:
        "Your browser doesn't support microphone access. Please use a modern browser like Chrome, Firefox, or Safari.",
    };
  }

  try {
    // 2. Try to actually acquire the mic — this is the definitive check.
    //    It also triggers the browser permission prompt if not yet granted.
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    // Release immediately — we just needed to verify access
    stream.getTracks().forEach((t) => t.stop());
    return { ok: true };
  } catch (err) {
    const e = err as DOMException;

    if (e.name === "NotAllowedError" || e.name === "PermissionDeniedError") {
      return {
        ok: false,
        reason:
          "Microphone access was denied. Please allow microphone permissions in your browser settings and try again.",
      };
    }

    if (e.name === "NotFoundError" || e.name === "DevicesNotFoundError") {
      return {
        ok: false,
        reason:
          "No microphone was detected. Please connect a microphone and try again.",
      };
    }

    return {
      ok: false,
      reason:
        "Could not access the microphone. Please check your device settings and try again.",
    };
  }
}

export default function LandingPage() {
  const router = useRouter();

  const sessionId = useMemo(() => crypto.randomUUID(), []);
  const sessionNamespace = `session-${sessionId}`;

  // --- State ---
  const [documents, setDocuments] = useState<DocumentItem[]>(INITIAL_DOCUMENTS);
  const [selectedDocs, setSelectedDocs] = useState<string[]>([]);
  const [voice, setVoice] = useState("Puck");
  const [buttonState, setButtonState] = useState<StartButtonState>("idle");
  const [uploadOpen, setUploadOpen] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState("");

  // Mic blocked dialog
  const [micDialogOpen, setMicDialogOpen] = useState(false);
  const [micDialogReason, setMicDialogReason] = useState("");

  // --- Handle pre-session document upload ---
  const handleFileUploaded = useCallback(
    async (file: File) => {
      setIsUploading(true);
      setUploadProgress("Uploading document...");

      try {
        const formData = new FormData();
        formData.append("file", file);
        formData.append("sessionId", sessionId);
        formData.append("namespace", sessionNamespace);

        const convertTimer = setTimeout(() => {
          setUploadProgress("Converting to text...");
        }, 2000);

        const indexTimer = setTimeout(() => {
          setUploadProgress("Indexing for search...");
        }, 12000);

        const res = await fetch("/api/documents/upload", {
          method: "POST",
          body: formData,
        });

        clearTimeout(convertTimer);
        clearTimeout(indexTimer);

        if (!res.ok) {
          const data = await res.json();
          throw new Error(data.error || "Upload failed");
        }

        const result = await res.json();

        const newDoc: DocumentItem = {
          id: result.documentId,
          name: result.title || result.fileName,
          description: `Uploaded just now — ${result.chunkCount} sections indexed`,
          type: getFileType(result.fileName),
          category: "default",
          chunkCount: result.chunkCount,
        };

        setDocuments((prev) => [newDoc, ...prev]);
        setSelectedDocs((prev) => [...prev, result.documentId]);

        setUploadOpen(false);
        setButtonState("ready");
      } catch (err) {
        console.error("Upload failed:", err);
        setUploadProgress(
          err instanceof Error
            ? `Error: ${err.message}`
            : "Upload failed. Please try again."
        );
        await new Promise((r) => setTimeout(r, 3000));
      } finally {
        setIsUploading(false);
        setUploadProgress("");
      }
    },
    [sessionId, sessionNamespace]
  );

  // --- Start session (with mic check) ---
  const handleStart = useCallback(async () => {
    setButtonState("starting");

    // Check mic before doing anything else
    const mic = await checkMicAccess();
    if (!mic.ok) {
      setMicDialogReason(mic.reason);
      setMicDialogOpen(true);
      setButtonState("idle");
      return;
    }

    try {
      const res = await fetch("/api/session/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          documentIds: selectedDocs,
          sourceNamespace: sessionNamespace,
          voice,
        }),
      });

      if (!res.ok) throw new Error("Failed to start session");

      const data = await res.json();

      setPendingSession({
        ...data,
        sourceNamespace: sessionNamespace,
      });

      router.push(`/session/${data.sessionId}`);
    } catch (err) {
      console.error("Start session failed:", err);
      setButtonState("idle");
    }
  }, [selectedDocs, voice, router, sessionId, sessionNamespace]);

  return (
    <div className="flex min-h-screen flex-col items-center bg-white dark:bg-zinc-950">
      {/* Header */}
      <header className="w-full border-b border-zinc-100 dark:border-zinc-800">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-500 text-white text-sm font-bold">
              A
            </div>
            <span className="text-lg font-semibold tracking-tight">ALISA</span>
          </div>
          <p className="text-xs text-zinc-400">AI Live Learning Companion</p>
        </div>
      </header>

      {/* Main content */}
      <main className="flex flex-1 flex-col items-center justify-center gap-10 px-6 py-12">
        <div className="text-center">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
            Learn by talking
          </h1>
          <p className="mt-2 text-zinc-500 max-w-md mx-auto">
            Start a voice conversation with your AI tutor. Select study
            materials or just jump straight in.
          </p>
        </div>

        <StartButton
          state={buttonState}
          onClick={handleStart}
          disabled={buttonState === "processing"}
        />

        <VoiceSelector selected={voice} onChange={setVoice} />

        <div className="flex w-full max-w-2xl items-center gap-4">
          <div className="h-px flex-1 bg-zinc-100 dark:bg-zinc-800" />
          <span className="text-xs text-zinc-400">Study materials</span>
          <div className="h-px flex-1 bg-zinc-100 dark:bg-zinc-800" />
        </div>

        <DocumentSelector
          documents={documents}
          selectedIds={selectedDocs}
          onSelectionChange={setSelectedDocs}
          onUploadClick={() => setUploadOpen(true)}
          disabled={buttonState === "processing" || buttonState === "starting"}
        />
      </main>

      {/* Upload dialog */}
      <UploadDialog
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        onFileUploaded={handleFileUploaded}
        isUploading={isUploading}
        uploadProgress={uploadProgress}
      />

      {/* Mic blocked dialog */}
      <MicBlockedDialog
        open={micDialogOpen}
        onOpenChange={setMicDialogOpen}
        reason={micDialogReason}
      />
    </div>
  );
}