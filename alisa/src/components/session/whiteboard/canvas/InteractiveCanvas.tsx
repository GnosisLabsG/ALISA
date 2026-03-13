// src/components/session/whiteboard/canvas/InteractiveCanvas.tsx
//
// Core interactive whiteboard component built on Excalidraw.
// Provides a full drawing canvas with pen, shapes, text, images,
// eraser, undo/redo — all out of the box from Excalidraw.
//
// Mouse offset fix:
//   Excalidraw calculates bounding rect offsets on mount. When embedded
//   inside animated modals (zoom-in, fade-in), the offsets are computed
//   before the animation completes → cursor/draw mismatch.
//   Fix: call excalidrawAPI.refresh() after a delay, and on every
//   container resize via ResizeObserver.
//   See: https://github.com/excalidraw/excalidraw/issues/7312
//   See: https://github.com/excalidraw/excalidraw/issues/7352

"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import { Excalidraw, MainMenu, WelcomeScreen } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import "./canvas-theme.css";
import { cn } from "@/lib/utils";

// -----------------------------------------------
// Types
// -----------------------------------------------

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ExcalidrawAPI = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ExcalidrawElementType = any;

export interface CanvasHandle {
  getApi(): ExcalidrawAPI | null;
  exportToBlob(): Promise<Blob | null>;
  clear(): void;
  getElements(): readonly ExcalidrawElementType[];
  addElements(elements: ExcalidrawElementType[]): void;
  scrollToContent(): void;
  setTool(type: string): void;
  /** Force Excalidraw to recalculate its offsets (fixes mouse position bugs) */
  refresh(): void;
}

export interface InteractiveCanvasProps {
  className?: string;
  onReady?: (handle: CanvasHandle) => void;
  onChange?: (elements: readonly ExcalidrawElementType[]) => void;
  initialElements?: ExcalidrawElementType[];
}

// -----------------------------------------------
// Component
// -----------------------------------------------

export function InteractiveCanvas({
  className,
  onReady,
  onChange,
  initialElements,
}: InteractiveCanvasProps) {
  const [api, setApi] = useState<ExcalidrawAPI>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  // -----------------------------------------------
  // Offset refresh — fixes mouse position in modals
  // -----------------------------------------------
  useEffect(() => {
    if (!api) return;

    // Refresh after mount animation completes (~350ms for animate-in)
    const t1 = setTimeout(() => api.refresh?.(), 100);
    const t2 = setTimeout(() => api.refresh?.(), 400);
    const t3 = setTimeout(() => api.refresh?.(), 800);

    // Also watch for container resize (panel collapse, window resize, etc.)
    const container = containerRef.current;
    let resizeObserver: ResizeObserver | null = null;

    if (container && typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => {
        // Small delay to let layout settle before recalculating
        setTimeout(() => api.refresh?.(), 50);
      });
      resizeObserver.observe(container);
    }

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
      resizeObserver?.disconnect();
    };
  }, [api]);

  // -----------------------------------------------
  // Build and expose the canvas handle
  // -----------------------------------------------
  useEffect(() => {
    if (!api) return;

    const handle: CanvasHandle = {
      getApi: () => api,

      exportToBlob: async () => {
        const els = api.getSceneElements();
        if (!els.length) return null;
        try {
          const { exportToBlob } = await import("@excalidraw/excalidraw");
          return await exportToBlob({
            elements: els,
            appState: {
              ...api.getAppState(),
              exportBackground: true,
            },
            files: api.getFiles(),
          });
        } catch (err) {
          console.error("[InteractiveCanvas] Export failed:", err);
          return null;
        }
      },

      clear: () => {
        api.resetScene();
      },

      getElements: () => api.getSceneElements(),

      addElements: (newElements) => {
        const existing = api.getSceneElementsIncludingDeleted();
        api.updateScene({
          elements: [...existing, ...newElements],
        });
      },

      scrollToContent: () => {
        const els = api.getSceneElements();
        if (els.length > 0) {
          api.scrollToContent(els, {
            fitToContent: true,
            animate: true,
            duration: 300,
          });
        }
      },

      setTool: (type: string) => {
        api.setActiveTool({ type });
      },

      refresh: () => {
        api.refresh?.();
      },
    };

    onReadyRef.current?.(handle);
  }, [api]);

  // -----------------------------------------------
  // Throttled onChange
  // -----------------------------------------------
  const changeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const handleChange = useCallback(
    (elements: readonly ExcalidrawElementType[], _appState: unknown, _files: unknown) => {
      if (changeTimer.current) clearTimeout(changeTimer.current);
      changeTimer.current = setTimeout(() => {
        onChangeRef.current?.(elements);
      }, 300);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (changeTimer.current) clearTimeout(changeTimer.current);
    };
  }, []);

  // -----------------------------------------------
  // Render
  // -----------------------------------------------

  return (
    <div
      ref={containerRef}
      className={cn("h-full w-full canvas-wrapper", className)}
      // Excalidraw needs the container to have a definite size
      // and no CSS transforms that would offset the bounding rect.
      style={{ position: "relative" }}
    >
      <Excalidraw
        excalidrawAPI={setApi}
        onChange={handleChange}
        theme="light"
        // Tell Excalidraw to listen for scroll events on parent
        // containers and recompute offsets automatically.
        handleKeyboardGlobally={false}
        UIOptions={{
          canvasActions: {
            export: false,
            saveToActiveFile: false,
            saveAsImage: false,
            toggleTheme: false,
          },
          tools: {
            image: true,
          },
        }}
        initialData={{
          elements: initialElements || [],
          appState: {
            viewBackgroundColor: "#ffffff",
            currentItemStrokeWidth: 2,
            currentItemFontSize: 20,
            activeTool: { type: "freedraw", lastActiveTool: null, locked: false, customType: null },
          },
        }}
      >
        <WelcomeScreen>
          <WelcomeScreen.Center>
            <WelcomeScreen.Center.Logo>
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-violet-100">
                <span className="text-xl font-bold text-violet-600">A</span>
              </div>
            </WelcomeScreen.Center.Logo>
            <WelcomeScreen.Center.Heading>
              Draw, annotate & explore
            </WelcomeScreen.Center.Heading>
            <WelcomeScreen.Hints.ToolbarHint />
            <WelcomeScreen.Hints.HelpHint />
          </WelcomeScreen.Center>
        </WelcomeScreen>

        <MainMenu>
          <MainMenu.DefaultItems.ClearCanvas />
          <MainMenu.DefaultItems.ChangeCanvasBackground />
          <MainMenu.Separator />
          <MainMenu.DefaultItems.Help />
        </MainMenu>
      </Excalidraw>
    </div>
  );
}