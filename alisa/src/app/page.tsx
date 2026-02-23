"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  DocumentSlider,
  StartButton,
  VantaFog,
  MicBlockedDialog,
  type DocumentItem,
  type StartButtonState,
} from "@/components/landing";
import { setPendingSession } from "@/lib/session/store";

// -----------------------------------------------
// Mock documents — replace with Supabase fetch
// -----------------------------------------------
const INITIAL_DOCUMENTS: DocumentItem[] = [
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
    if (e.name === "NotAllowedError" || e.name === "PermissionDeniedError") {
      return {
        ok: false,
        reason:
          "Microphone access was denied. Please allow it in your browser settings.",
      };
    }
    if (e.name === "NotFoundError" || e.name === "DevicesNotFoundError") {
      return {
        ok: false,
        reason: "No microphone detected. Please connect one and try again.",
      };
    }
    return {
      ok: false,
      reason: "Could not access the microphone. Check your device settings.",
    };
  }
}

export default function LandingPage() {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const sessionId = useMemo(() => crypto.randomUUID(), []);
  const sessionNamespace = `session-${sessionId}`;

  const [documents, setDocuments] =
    useState<DocumentItem[]>(INITIAL_DOCUMENTS);
  const [buttonState, setButtonState] = useState<StartButtonState>("idle");
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState("");
  const [uploadFileName, setUploadFileName] = useState("");

  const [micDialogOpen, setMicDialogOpen] = useState(false);
  const [micDialogReason, setMicDialogReason] = useState("");

  const [selectedDocs, setSelectedDocs] = useState<string[]>([]);

  const toggleDoc = useCallback((id: string) => {
    setSelectedDocs((prev) =>
      prev.includes(id) ? prev.filter((d) => d !== id) : [...prev, id]
    );
  }, []);

  // --- Direct file upload (no dialog) ---
  const handleFileChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      e.target.value = "";

      setIsUploading(true);
      setUploadProgress("Uploading...");
      setUploadFileName(file.name);

      try {
        const formData = new FormData();
        formData.append("file", file);
        formData.append("sessionId", sessionId);
        formData.append("namespace", sessionNamespace);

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
          body: formData,
        });

        clearTimeout(t1);
        clearTimeout(t2);

        if (!res.ok) {
          const data = await res.json();
          throw new Error(data.error || "Upload failed");
        }

        const result = await res.json();

        setDocuments((prev) => [
          {
            id: result.documentId,
            name: result.title || result.fileName,
            description: `${result.chunkCount} sections indexed`,
            type: getFileType(result.fileName),
            category: "default",
            chunkCount: result.chunkCount,
          },
          ...prev,
        ]);
        setSelectedDocs((prev) => [result.documentId, ...prev]);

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
    [sessionId, sessionNamespace]
  );

  // --- Start session ---
  const handleStart = useCallback(async () => {
    setButtonState("starting");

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
          voice: "Kore",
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
  }, [selectedDocs, router, sessionId, sessionNamespace]);

  return (
    <div className="relative flex min-h-dvh flex-col items-center justify-between overflow-hidden">
      <VantaFog />

      {/* Spacer */}
      <div />

      {/* Center — heading + button */}
      <main className="relative z-10 flex flex-col items-center gap-10 px-6">
        <div className="text-center">
          <h1 className="text-4xl font-bold tracking-tight text-zinc-800 sm:text-5xl">
            Learn by talking
          </h1>
          <p className="mt-3 max-w-md text-zinc-500">
            Start a voice conversation with your AI learning companion
          </p>
        </div>

        <StartButton
          state={buttonState}
          onClick={handleStart}
          disabled={buttonState === "processing" || isUploading}
        />
      </main>

      {/* Bottom — study materials */}
      <div className="relative z-10 flex w-full flex-col items-center gap-5 px-6 pb-10">
        <div className="flex w-full max-w-md items-center gap-4">
          <div className="h-px flex-1 bg-zinc-700/30" />
          <span className="text-xs font-medium uppercase tracking-wider text-zinc-700">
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

      {/* Hidden file input — triggered by "+" button */}
      <input
        ref={fileInputRef}
        type="file"
        className="hidden"
        accept=".pdf,.docx,.txt,.md"
        onChange={handleFileChange}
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