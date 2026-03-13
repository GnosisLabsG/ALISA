// src/components/session/whiteboard/canvas/ExcalidrawWrapper.tsx
//
// Next.js dynamic import wrapper. Excalidraw uses browser APIs (canvas, DOM)
// and cannot render server-side. This wrapper handles the dynamic import
// with SSR disabled and shows a loading skeleton while the chunk loads.

"use client";

import dynamic from "next/dynamic";

export const ExcalidrawCanvas = dynamic(
  () =>
    import("./InteractiveCanvas").then((m) => {
      // Return as default export for dynamic() compatibility
      return { default: m.InteractiveCanvas };
    }),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full w-full items-center justify-center bg-white rounded-2xl">
        <div className="flex flex-col items-center gap-3 text-zinc-400">
          <div className="h-7 w-7 animate-spin rounded-full border-2 border-zinc-200 border-t-violet-500" />
          <span className="text-xs font-medium">Loading canvas...</span>
        </div>
      </div>
    ),
  }
);

// Re-export types for consumers
export type { CanvasHandle, InteractiveCanvasProps } from "./InteractiveCanvas";