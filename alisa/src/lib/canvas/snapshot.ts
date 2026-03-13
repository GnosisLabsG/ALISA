// src/lib/canvas/snapshot.ts
//
// CanvasSnapshotEngine — captures the Excalidraw canvas as a JPEG image
// and sends it to Gemini so the AI can "see" what the user has drawn.
//
// Design:
//   - Activity-based: only snapshots after the user stops drawing (debounced)
//   - Deduplication: tracks element count + hash to avoid sending identical frames
//   - Rate-limited: minimum interval between snapshots (SNAPSHOT_MIN_INTERVAL_MS)
//   - Lightweight: JPEG quality tuned for readability, not pixel-perfection
//   - Gated: paused during AI speech to avoid confusing the model
//
// Flow:
//   1. InteractiveWhiteboard calls onDrawingActivity() when elements change
//   2. Engine debounces (waits for user to stop drawing)
//   3. Captures canvas via CanvasBridge.snapshot()
//   4. Converts blob to base64
//   5. Calls the provided sendImage callback (wired to GeminiLiveClient.sendImage)
//   6. Queues a context message describing the snapshot
//
// The AI receives both the image AND a text description so it can
// reference what it sees naturally in conversation.

import type { CanvasBridge } from "./bridge";

// -----------------------------------------------
// Config
// -----------------------------------------------

const SNAPSHOT_DEBOUNCE_MS = 2500;   // Wait 2.5s after last draw before capturing
const SNAPSHOT_MIN_INTERVAL_MS = 8000; // Min 8s between snapshots
const SNAPSHOT_JPEG_QUALITY = 0.65;   // Lower quality = smaller payload

// -----------------------------------------------
// Types
// -----------------------------------------------

export interface SnapshotCallbacks {
  /** Send an image to Gemini (base64 JPEG, mime type, optional text) */
  sendImage: (base64: string, mimeType: string, text: string) => void;
  /** Queue a context message for the AI */
  queueContext: (text: string) => void;
  /** Check if the AI is currently speaking (gate snapshots) */
  isAiSpeaking: () => boolean;
}

// -----------------------------------------------
// CanvasSnapshotEngine
// -----------------------------------------------

export class CanvasSnapshotEngine {
  private bridge: CanvasBridge | null = null;
  private callbacks: SnapshotCallbacks | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private lastSnapshotAt = 0;
  private lastElementCount = 0;
  private lastElementHash = "";
  private _active = false;
  private _paused = false;

  // --- Lifecycle ---

  /**
   * Start the snapshot engine.
   * @param bridge - The CanvasBridge instance (for canvas access)
   * @param callbacks - Functions to send images/context to Gemini
   */
  start(bridge: CanvasBridge, callbacks: SnapshotCallbacks) {
    this.bridge = bridge;
    this.callbacks = callbacks;
    this._active = true;
    this._paused = false;
    this.lastSnapshotAt = 0;
    this.lastElementCount = 0;
    this.lastElementHash = "";
    console.log("[CanvasSnapshot] Started");
  }

  /** Stop the engine and clear timers. */
  stop() {
    this._active = false;
    this._paused = false;
    this.clearDebounce();
    this.bridge = null;
    this.callbacks = null;
    console.log("[CanvasSnapshot] Stopped");
  }

  /** Temporarily pause (e.g. during reconnection). */
  pause() {
    this._paused = true;
  }

  /** Resume after pause. */
  resume() {
    this._paused = false;
  }

  get active() {
    return this._active;
  }

  // --- Activity signal ---

  /**
   * Called when the user modifies canvas elements (drawing, adding shapes, etc.).
   * Debounces and triggers a snapshot after the user stops interacting.
   *
   * @param elementCount - Current number of non-deleted elements on canvas
   */
  onDrawingActivity(elementCount: number) {
    if (!this._active || this._paused) return;

    // Check if AI is speaking — don't snapshot during speech
    if (this.callbacks?.isAiSpeaking()) return;

    // Quick check: if element count hasn't changed, skip
    // (This catches scroll/zoom events that fire onChange without real changes)
    if (elementCount === this.lastElementCount && elementCount > 0) return;

    // Reset debounce timer
    this.clearDebounce();
    this.debounceTimer = setTimeout(() => {
      this.captureAndSend();
    }, SNAPSHOT_DEBOUNCE_MS);
  }

  // --- Capture ---

  private async captureAndSend() {
    if (!this._active || !this.bridge || !this.callbacks) return;
    if (this._paused) return;

    // Rate limit
    const now = Date.now();
    if (now - this.lastSnapshotAt < SNAPSHOT_MIN_INTERVAL_MS) {
      console.log("[CanvasSnapshot] Rate limited, skipping");
      return;
    }

    // Gate: don't send while AI is talking
    if (this.callbacks.isAiSpeaking()) {
      console.log("[CanvasSnapshot] AI speaking, deferring");
      return;
    }

    try {
      // Get current element state for dedup
      const handle = this.bridge.isConnected ? this.bridge : null;
      if (!handle) return;

      const blob = await this.bridge.snapshot();
      if (!blob) {
        console.log("[CanvasSnapshot] Empty canvas, skipping");
        return;
      }

      // Size check — don't send huge images
      if (blob.size > 5 * 1024 * 1024) {
        console.warn("[CanvasSnapshot] Image too large, skipping:", blob.size);
        return;
      }

      // Convert to base64
      const base64 = await blobToBase64(blob);
      if (!base64) return;

      // Simple dedup: check blob size as a rough hash
      const sizeHash = `${blob.size}-${Math.round(blob.size / 1000)}`;
      if (sizeHash === this.lastElementHash) {
        console.log("[CanvasSnapshot] Canvas unchanged (dedup), skipping");
        return;
      }

      // Build description for the AI
      const aiBlockCount = this.bridge.blockCount;
      const description = buildSnapshotDescription(aiBlockCount);

      // Send the image to Gemini
      this.callbacks.sendImage(base64, "image/jpeg", description);

      // Also queue a context message
      this.callbacks.queueContext(
        "[CANVAS_SNAPSHOT] The student's whiteboard canvas has been updated. " +
        "You should be receiving an image of their current canvas. " +
        description + " " +
        "If you notice annotations, circles, arrows, or handwriting near your " +
        "content blocks, acknowledge what they've drawn and respond helpfully."
      );

      // Update tracking state
      this.lastSnapshotAt = now;
      this.lastElementHash = sizeHash;

      console.log(
        `[CanvasSnapshot] Sent — ${(blob.size / 1024).toFixed(1)}KB, ` +
        `${aiBlockCount} AI blocks`
      );
    } catch (err) {
      console.error("[CanvasSnapshot] Capture failed:", err);
    }
  }

  // --- Helpers ---

  private clearDebounce() {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }
}

// -----------------------------------------------
// Helpers
// -----------------------------------------------

function buildSnapshotDescription(aiBlockCount: number): string {
  const parts: string[] = [];

  if (aiBlockCount > 0) {
    parts.push(
      `The canvas has ${aiBlockCount} AI-generated content block${aiBlockCount > 1 ? "s" : ""}.`
    );
  }

  parts.push(
    "The student may have drawn annotations, arrows, circles, " +
    "text, or other markings on or around the content."
  );

  return parts.join(" ");
}

async function blobToBase64(blob: Blob): Promise<string | null> {
  try {
    // Try to re-encode as JPEG with lower quality for smaller payloads
    const bitmap = await createImageBitmap(blob);
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) return fallbackBlobToBase64(blob);

    ctx.drawImage(bitmap, 0, 0);
    const jpegBlob = await canvas.convertToBlob({
      type: "image/jpeg",
      quality: SNAPSHOT_JPEG_QUALITY,
    });

    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = reader.result as string;
        resolve(result.split(",")[1] || null);
      };
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(jpegBlob);
    });
  } catch {
    return fallbackBlobToBase64(blob);
  }
}

async function fallbackBlobToBase64(blob: Blob): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      resolve(result.split(",")[1] || null);
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  });
}