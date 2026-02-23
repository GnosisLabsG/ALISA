// src/components/landing/MicBlockedDialog.tsx

"use client";

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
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
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-red-50 dark:bg-red-500/10">
            <MicOff className="h-6 w-6 text-red-500" />
          </div>
          <DialogTitle className="text-center">
            Microphone Required
          </DialogTitle>
          <DialogDescription className="text-center">
            {reason}
          </DialogDescription>
        </DialogHeader>
        <div className="flex justify-center pt-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Got it
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}