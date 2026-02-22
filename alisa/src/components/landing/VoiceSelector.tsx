// src/components/landing/VoiceSelector.tsx

"use client";

import { cn } from "@/lib/utils";

export interface VoiceOption {
  id: string;
  name: string;
  description: string;
}

const VOICES: VoiceOption[] = [
  { id: "Puck", name: "Puck", description: "Upbeat & clear" },
  { id: "Kore", name: "Kore", description: "Calm & warm" },
  { id: "Charon", name: "Charon", description: "Deep & steady" },
  { id: "Fenrir", name: "Fenrir", description: "Friendly & bright" },
  { id: "Aoede", name: "Aoede", description: "Soft & gentle" },
];

interface VoiceSelectorProps {
  selected: string;
  onChange: (voice: string) => void;
}

export function VoiceSelector({ selected, onChange }: VoiceSelectorProps) {
  return (
    <div className="flex flex-col items-center gap-2">
      <p className="text-xs text-zinc-400">Voice</p>
      <div className="flex gap-2">
        {VOICES.map((v) => (
          <button
            key={v.id}
            onClick={() => onChange(v.id)}
            title={v.description}
            className={cn(
              "rounded-full px-3 py-1.5 text-xs font-medium transition-all",
              selected === v.id
                ? "bg-blue-500 text-white shadow-sm"
                : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-700"
            )}
          >
            {v.name}
          </button>
        ))}
      </div>
    </div>
  );
}