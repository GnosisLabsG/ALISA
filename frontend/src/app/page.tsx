"use client";

import { useSession } from "@/hooks/useSession";
import { SessionLauncher } from "@/components/SessionLauncher";
import { VoiceCircle } from "@/components/VoiceCircle";
import { Whiteboard } from "@/components/Whiteboard";
import { Transcript } from "@/components/Transcript";
import { UploadButton } from "@/components/UploadButton";

export default function Home() {
  const {
    status,
    aiState,
    error,
    whiteboardVisible,
    whiteboardTitle,
    whiteboardElements,
    showUpload,
    uploadType,
    uploadMessage,
    transcript,
    startSession,
    endSession,
    sendImage,
  } = useSession();

  // ============================================
  // Idle / Error → Show launcher
  // ============================================
  if (status === "idle" || status === "preparing" || status === "connecting" || status === "error") {
    return (
      <main className="min-h-screen bg-slate-950">
        <SessionLauncher status={status} onStartSession={startSession} />

        {/* Error toast */}
        {error && (
          <div className="fixed bottom-6 left-1/2 -translate-x-1/2 px-5 py-3 rounded-xl bg-red-500/10 border border-red-400/30 text-red-300 text-sm max-w-md text-center animate-fade-in">
            {error}
          </div>
        )}
      </main>
    );
  }

  // ============================================
  // Active session
  // ============================================
  return (
    <main className="min-h-screen bg-slate-950 flex flex-col">
      {/* Top bar */}
      <header className="flex items-center justify-between px-6 py-3 border-b border-slate-800/50">
        <div className="flex items-center gap-3">
          <h1 className="text-lg font-semibold bg-gradient-to-r from-indigo-400 to-purple-400 bg-clip-text text-transparent">
            ALISA
          </h1>
          <span className="text-xs text-green-400/80 flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full bg-green-400 animate-pulse" />
            Live
          </span>
        </div>
        <button
          onClick={endSession}
          className="px-3 py-1.5 rounded-lg text-xs text-red-400/70 border border-red-400/20 
            hover:border-red-400/40 hover:text-red-400 transition-all"
        >
          End Session
        </button>
      </header>

      {/* Main content area */}
      <div className="flex-1 flex">
        {/* Whiteboard mode: split layout */}
        {whiteboardVisible ? (
          <>
            {/* Whiteboard takes most of the space */}
            <div className="flex-1 p-4">
              <Whiteboard
                title={whiteboardTitle}
                elements={whiteboardElements}
              />
            </div>

            {/* Voice circle in sidebar */}
            <div className="w-36 flex flex-col items-center justify-center border-l border-slate-800/50 py-6">
              <VoiceCircle
                aiState={aiState}
                compact
                onEndSession={endSession}
              />
            </div>
          </>
        ) : (
          /* Voice-only mode: circle centered */
          <div className="flex-1 flex flex-col items-center justify-center gap-6">
            <VoiceCircle
              aiState={aiState}
              onEndSession={endSession}
            />
          </div>
        )}
      </div>

      {/* Bottom area: transcript + upload */}
      <div className="px-6 py-4 flex flex-col items-center gap-3 border-t border-slate-800/50">
        {/* Upload prompt (shown when AI requests it) */}
        {showUpload && (
          <UploadButton
            uploadType={uploadType}
            message={uploadMessage}
            onImageUpload={sendImage}
            onClose={() => {}} // Upload state managed by server events
          />
        )}

        {/* Transcript */}
        <Transcript entries={transcript} />
      </div>

      {/* Error toast */}
      {error && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 px-5 py-3 rounded-xl bg-red-500/10 border border-red-400/30 text-red-300 text-sm max-w-md text-center animate-fade-in">
          {error}
        </div>
      )}
    </main>
  );
}