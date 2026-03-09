// alisa/src/components/landing/MicBlockedDialog.tsx

"use client";

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { MicOff } from "lucide-react";

interface MicBlockedDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  reason: string;
}

export function MicBlockedDialog({
  open,
  onOpenChange,
  reason,
}: MicBlockedDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm rounded-3xl border-white/30 bg-white shadow-2xl [&>button]:hidden mx-4 sm:mx-auto">
        <DialogHeader>
          <div className="mx-auto mb-3">
            {/* Icon with fog background */}
            <div className="relative flex h-14 w-14 sm:h-16 sm:w-16 items-center justify-center overflow-hidden rounded-full">
              <div
                className="absolute inset-0"
                style={{
                  background:
                    "radial-gradient(circle at 30% 40%, rgba(253,164,175,0.7), transparent 65%), " +
                    "radial-gradient(circle at 70% 60%, rgba(244,114,182,0.5), transparent 60%), " +
                    "radial-gradient(circle at 50% 50%, rgba(252,205,213,0.6), transparent 70%)",
                  animation: "fogDrift 8s ease-in-out infinite alternate",
                }}
              />
              <div className="absolute inset-0 bg-white/15 backdrop-blur-[2px]" />
              <MicOff className="relative z-10 h-6 w-6 sm:h-7 sm:w-7 text-white/90" />
            </div>
          </div>
          <DialogTitle className="text-center text-zinc-800 text-base sm:text-lg">
            Microphone Required
          </DialogTitle>
          <DialogDescription className="text-center text-zinc-500 text-sm">
            {reason}
          </DialogDescription>
        </DialogHeader>
        <div className="flex justify-center pt-3">
          <button
            onClick={() => onOpenChange(false)}
            className="rounded-xl border border-zinc-200 bg-white px-6 py-2.5 text-sm font-medium text-zinc-700 transition-all hover:bg-zinc-50 hover:shadow-lg active:scale-[0.98] cursor-pointer"
          >
            Got it
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}