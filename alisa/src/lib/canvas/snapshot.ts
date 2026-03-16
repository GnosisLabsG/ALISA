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
//   - Reconciliation: on every debounced activity, reconciles bridge tracking
//     with the actual canvas scene BEFORE attempting a snapshot. This runs
//     even when the snapshot itself is rate-limited, ensuring deletions are
//     detected promptly. Removed blocks are:
//       1. Reported to useLiveSession via onBlocksRemovedByUser callback
//          (removes from whiteboard React state → AI Notes panel updates)
//       2. Reported to Gemini via queueContext
//          (AI knows blocks are gone)
//
// Flow:
//   1. InteractiveWhiteboard calls onDrawingActivity() when elements change
//   2. Engine debounces (waits for user to stop drawing)
//   3. **Reconciles** bridge block tracking with scene (detects user deletions)
//   4. If blocks were deleted: notifies useLiveSession + queues AI context
//   5. Captures canvas via CanvasBridge.snapshot() (if not rate-limited)
//   6. Converts blob to base64
//   7. Calls the provided sendImage callback
//   8. Queues a context message describing the snapshot

import type { CanvasBridge } from "./bridge";

// -----------------------------------------------
// Config
// -----------------------------------------------

const SNAPSHOT_DEBOUNCE_MS = 2500;   // Wait 2.5s after last draw before capturing
const SNAPSHOT_MIN_INTERVAL_MS = 8000; // Min 8s between snapshots
const SNAPSHOT_JPEG_QUALITY = 0.65;   // Lower quality = smaller payload

// Reconciliation has its own shorter debounce — we want to detect
// deletions quickly even if the full snapshot is rate-limited.
const RECONCILE_DEBOUNCE_MS = 1000;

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
  /**
   * Called when reconciliation detects that the user deleted AI blocks
   * from the canvas via Excalidraw's UI (eraser, delete key, etc.).
   * useLiveSession should remove these items from whiteboard React state
   * so the AI Notes panel stays in sync.
   */
  onBlocksRemovedByUser?: (itemIds: string[]) => void;
}

// -----------------------------------------------
// CanvasSnapshotEngine
// -----------------------------------------------

export class CanvasSnapshotEngine {
  private bridge: CanvasBridge | null = null;
  private callbacks: SnapshotCallbacks | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private reconcileTimer: ReturnType<typeof setTimeout> | null = null;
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
    this.clearReconcileTimer();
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
   * Also schedules a faster reconciliation check to detect deletions promptly.
   *
   * @param elementCount - Current number of non-deleted elements on canvas
   */
  onDrawingActivity(elementCount: number) {
    if (!this._active || this._paused) return;

    // Check if AI is speaking — don't process during speech
    if (this.callbacks?.isAiSpeaking()) return;

    // Detect if element count DECREASED — likely a deletion.
    // Schedule a fast reconciliation even before the full snapshot debounce.
    const countDecreased = elementCount < this.lastElementCount && this.lastElementCount > 0;
    this.lastElementCount = elementCount;

    // Fast reconciliation on potential deletion (1s debounce)
    if (countDecreased) {
      this.scheduleReconciliation();
    }

    // Full snapshot debounce (2.5s)
    this.clearDebounce();
    this.debounceTimer = setTimeout(() => {
      this.captureAndSend();
    }, SNAPSHOT_DEBOUNCE_MS);
  }

  // --- Reconciliation ---

  /**
   * Schedule a fast reconciliation check.
   * Called when element count decreases (likely user deletion).
   */
  private scheduleReconciliation() {
    if (this.reconcileTimer) return; // Already scheduled

    this.reconcileTimer = setTimeout(() => {
      this.reconcileTimer = null;
      this.runReconciliation();
    }, RECONCILE_DEBOUNCE_MS);
  }

  private clearReconcileTimer() {
    if (this.reconcileTimer) {
      clearTimeout(this.reconcileTimer);
      this.reconcileTimer = null;
    }
  }

  /**
   * Run reconciliation: check if user deleted any AI blocks from canvas.
   * Notifies both useLiveSession (to update React state) and the AI
   * (via context message).
   */
  private runReconciliation() {
    if (!this._active || !this.bridge || !this.callbacks) return;
    if (this._paused) return;

    const removedItemIds = this.bridge.reconcileWithScene();

    if (removedItemIds.length > 0) {
      console.log(
        `[CanvasSnapshot] Reconciled: ${removedItemIds.length} blocks removed by user:`,
        removedItemIds
      );

      // 1. Notify useLiveSession to remove from whiteboard React state
      //    This updates the AI Notes panel immediately.
      this.callbacks.onBlocksRemovedByUser?.(removedItemIds);

      // 2. Notify the AI via context message
      const names = removedItemIds.map((id) => `"${id}"`).join(", ");
      this.callbacks.queueContext(
        `[CANVAS: BLOCKS_DELETED_BY_STUDENT] The student deleted ${removedItemIds.length} AI content block(s) from the canvas: ${names}. ` +
        `These blocks have been removed from both the canvas and the AI Notes panel. ` +
        `Do NOT re-add or mention these blocks unless the student asks for them.`
      );
    }
  }

  // --- Capture ---

  private async captureAndSend() {
    if (!this._active || !this.bridge || !this.callbacks) return;
    if (this._paused) return;

    // Always run reconciliation before capture, even if snapshot will be
    // rate-limited. This ensures deletions are detected promptly.
    this.runReconciliation();

    // Rate limit the actual snapshot
    const now = Date.now();
    if (now - this.lastSnapshotAt < SNAPSHOT_MIN_INTERVAL_MS) {
      console.log("[CanvasSnapshot] Rate limited, skipping snapshot (reconciliation still ran)");
      return;
    }

    // Gate: don't send while AI is talking
    if (this.callbacks.isAiSpeaking()) {
      console.log("[CanvasSnapshot] AI speaking, deferring");
      return;
    }

    try {
      const handle = this.bridge.isConnected ? this.bridge : null;
      if (!handle) return;

      const blob = await this.bridge.snapshot();
      if (!blob) {
        console.log("[CanvasSnapshot] Empty canvas, skipping");
        return;
      }

      // Size check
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