// alisa/src/components/landing/InfoButton.tsx

"use client";

import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { HelpCircle, Sparkles, BookOpen, Mic, PenTool } from "lucide-react";

export function InfoButton() {
  const [open, setOpen] = useState(false);

  return (
    <>
      {/* 
        Positioned top-right on mobile to avoid overlapping the document slider tray.
        Bottom-right on sm+ where there's more space.
      */}
      <button
        onClick={() => setOpen(true)}
        className="cursor-pointer fixed top-4 right-4 sm:top-auto sm:bottom-5 sm:right-5 z-20 flex h-10 w-10 items-center justify-center rounded-full border border-white/40 bg-white/30 text-zinc-500 shadow-lg backdrop-blur-sm transition-all hover:bg-white/50 hover:text-zinc-700 hover:scale-105 active:scale-95"
        title="About ALISA"
      >
        <HelpCircle className="h-5 w-5" />
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg rounded-3xl border-white/30 bg-white shadow-2xl [&>button]:hidden max-h-[90dvh] overflow-y-auto mx-4 sm:mx-auto">
          <DialogHeader>
            <div className="mx-auto mb-3">
              {/* Icon with fog background */}
              <div className="relative flex h-16 w-16 items-center justify-center overflow-hidden rounded-full">
                <div
                  className="absolute inset-0"
                  style={{
                    background:
                      "radial-gradient(circle at 30% 40%, rgba(196,181,253,0.7), transparent 65%), " +
                      "radial-gradient(circle at 70% 60%, rgba(253,164,175,0.5), transparent 60%), " +
                      "radial-gradient(circle at 50% 50%, rgba(243,232,255,0.8), transparent 70%)",
                    animation: "fogDrift 8s ease-in-out infinite alternate",
                  }}
                />
                <div className="absolute inset-0 bg-white/15 backdrop-blur-[2px]" />
                <Sparkles className="relative z-10 h-7 w-7 text-white/90" />
              </div>
            </div>
            <DialogTitle className="text-center text-zinc-800">
              About ALISA
            </DialogTitle>
            <DialogDescription className="text-center text-sm text-zinc-500">
              <span className="font-semibold text-violet-500">A</span>rtificial{" "}
              <span className="font-semibold text-violet-500">L</span>earning{" "}
              <span className="font-semibold text-violet-500">I</span>ntelligent...{" "}
              <span className="font-semibold text-violet-500">S</span>omething{" "}
              <span className="font-semibold text-violet-500">A</span>mazing{" "}
              <span className="">¯\_(ツ)_/¯</span>
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 px-1 pt-2">
            <p className="text-sm leading-relaxed text-zinc-600">
              ALISA is your AI-powered live learning companion. Start a voice
              conversation, and she&apos;ll tutor you through any topic — explaining
              concepts, solving problems step-by-step, and drawing on a
              whiteboard in real time.
            </p>

            <div className="space-y-2.5">
              <Feature icon={Mic} text="Voice-first — just talk naturally and learn" />
              <Feature icon={BookOpen} text="Upload study materials for context-aware tutoring" />
              <Feature icon={PenTool} text="Live whiteboard with math, code, diagrams & more" />
            </div>
          </div>

          <div className="flex justify-center pt-3">
            <button
              onClick={() => setOpen(false)}
              className="rounded-xl border border-zinc-200 bg-white px-6 py-2.5 text-sm font-medium text-zinc-700 transition-all hover:bg-zinc-50 hover:shadow-lg active:scale-[0.98] cursor-pointer"
            >
              Got it
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Feature({ icon: Icon, text }: { icon: React.ElementType; text: string }) {
  return (
    <div className="flex items-start gap-2.5">
      <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-violet-50">
        <Icon className="h-3.5 w-3.5 text-violet-500" />
      </div>
      <p className="text-sm text-zinc-600">{text}</p>
    </div>
  );
}