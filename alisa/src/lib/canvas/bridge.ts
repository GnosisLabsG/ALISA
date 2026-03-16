// src/lib/canvas/bridge.ts
//
// CanvasBridge — translates AI tool calls into Excalidraw canvas operations.
//
// This is the glue between useLiveSession's tool call handlers and the
// Excalidraw canvas. When the AI calls add_to_whiteboard, highlight, edit,
// or clear, the bridge creates/modifies Excalidraw elements on the canvas.
//
// Design:
//   - Content blocks are placed as grouped elements (frame + title + body text)
//   - Auto-layout stacks blocks vertically with padding
//   - Highlights are semi-transparent colored rectangles overlaid on content
//   - A blockMap tracks which canvas elements belong to which whiteboard item
//   - stripMarkdown converts rich markdown to clean text for canvas rendering
//   - The full rich rendering (LaTeX, code, mermaid) stays in the AI Notes panel
//   - reconcileWithScene() syncs bridge tracking with actual canvas state,
//     detecting when the user deletes AI blocks via Excalidraw's UI
//
// The canvas shows a SIMPLIFIED visual representation. Think of it as
// the teacher's handwritten summary on the board, not a pixel-perfect
// rendering of the notes. Students annotate around these visual anchors.

import type { CanvasHandle } from "@/components/session/whiteboard/canvas";
import {
  makeId,
  createRectangle,
  createText,
  createEllipse,
} from "./elements";

// -----------------------------------------------
// Config
// -----------------------------------------------

const CANVAS_PADDING_X = 60;
const CANVAS_START_Y = 60;
const BLOCK_WIDTH = 520;
const BLOCK_GAP = 40;
const BLOCK_PADDING = 20;
const TITLE_FONT_SIZE = 18;
const BODY_FONT_SIZE = 15;
const MAX_BODY_LINES = 30;
const MAX_LINE_CHARS = 70;

// Color palette for content blocks — cycles through
const BLOCK_PALETTES = [
  { bg: "#faf5ff", stroke: "#ddd6fe", title: "#5b21b6", accent: "#7c3aed" }, // violet
  { bg: "#eff6ff", stroke: "#bfdbfe", title: "#1e40af", accent: "#3b82f6" }, // blue
  { bg: "#f0fdf4", stroke: "#bbf7d0", title: "#166534", accent: "#22c55e" }, // green
  { bg: "#fefce8", stroke: "#fde68a", title: "#854d0e", accent: "#eab308" }, // yellow
  { bg: "#fdf2f8", stroke: "#fbcfe8", title: "#9d174d", accent: "#ec4899" }, // pink
];

// Highlight style → color mapping
const HIGHLIGHT_COLORS: Record<string, { stroke: string; bg: string }> = {
  highlight: { stroke: "#fbbf24", bg: "rgba(251, 191, 36, 0.15)" },
  red:       { stroke: "#ef4444", bg: "rgba(239, 68, 68, 0.12)" },
  green:     { stroke: "#22c55e", bg: "rgba(34, 197, 94, 0.12)" },
  blue:      { stroke: "#3b82f6", bg: "rgba(59, 130, 246, 0.12)" },
  underline: { stroke: "#7c3aed", bg: "transparent" },
};

// -----------------------------------------------
// Block tracking
// -----------------------------------------------

interface CanvasBlock {
  /** The whiteboard item ID (from add_to_whiteboard) */
  itemId: string;
  /** IDs of all Excalidraw elements belonging to this block */
  elementIds: string[];
  /** Group ID used to group the block's elements */
  groupId: string;
  /** Position and size on canvas */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Which palette index was used */
  paletteIdx: number;
}

// -----------------------------------------------
// CanvasBridge
// -----------------------------------------------

export class CanvasBridge {
  private handle: CanvasHandle | null = null;
  private blocks: Map<string, CanvasBlock> = new Map();
  private nextY = CANVAS_START_Y;
  private blockCounter = 0;

  // ---- Lifecycle ----

  /** Attach the canvas handle. Call once after Excalidraw mounts. */
  setHandle(handle: CanvasHandle | null) {
    this.handle = handle;
  }

  /** Whether a canvas is currently connected. */
  get isConnected(): boolean {
    return this.handle !== null;
  }

  /** Reset all tracking state (call on session end). */
  reset() {
    this.blocks.clear();
    this.nextY = CANVAS_START_Y;
    this.blockCounter = 0;
  }

  // ---- Content blocks ----

  /**
   * Place a content block on the canvas.
   * Called when the AI invokes add_to_whiteboard.
   *
   * @param itemId - The whiteboard item ID (from the tool response)
   * @param content - Raw markdown content
   * @param title - Optional title
   * @returns The block's position info, or null if no canvas
   */
  addContentBlock(
    itemId: string,
    content: string,
    title?: string
  ): CanvasBlock | null {
    if (!this.handle) return null;

    const palette = BLOCK_PALETTES[this.blockCounter % BLOCK_PALETTES.length];
    const groupId = makeId();
    const x = CANVAS_PADDING_X;
    const y = this.nextY;

    // Strip markdown for canvas text representation
    const cleanText = stripMarkdown(content);
    const wrappedText = wrapText(cleanText, MAX_LINE_CHARS, MAX_BODY_LINES);

    // Estimate block dimensions
    const titleHeight = title ? TITLE_FONT_SIZE * 1.5 + 8 : 0;
    const bodyLines = wrappedText.split("\n").length;
    const bodyHeight = bodyLines * BODY_FONT_SIZE * 1.35 + 8;
    const blockHeight = BLOCK_PADDING * 2 + titleHeight + bodyHeight;

    const elements: Record<string, unknown>[] = [];
    const elementIds: string[] = [];

    // Background frame
    const bgId = makeId();
    elements.push(
      createRectangle({
        id: bgId,
        x,
        y,
        width: BLOCK_WIDTH,
        height: blockHeight,
        strokeColor: palette.stroke,
        backgroundColor: palette.bg,
        fillStyle: "solid",
        strokeWidth: 1,
        roundness: { type: 3 },
        groupIds: [groupId],
      })
    );
    elementIds.push(bgId);

    // Title text
    let contentY = y + BLOCK_PADDING;
    if (title) {
      const titleId = makeId();
      elements.push(
        createText({
          id: titleId,
          x: x + BLOCK_PADDING,
          y: contentY,
          text: title,
          fontSize: TITLE_FONT_SIZE,
          fontFamily: 2,
          strokeColor: palette.title,
          groupIds: [groupId],
        })
      );
      elementIds.push(titleId);
      contentY += titleHeight;
    }

    // Body text
    const bodyId = makeId();
    elements.push(
      createText({
        id: bodyId,
        x: x + BLOCK_PADDING,
        y: contentY,
        text: wrappedText,
        fontSize: BODY_FONT_SIZE,
        fontFamily: 2,
        strokeColor: "#374151",
        groupIds: [groupId],
        width: BLOCK_WIDTH - BLOCK_PADDING * 2,
      })
    );
    elementIds.push(bodyId);

    // Add to canvas
    this.handle.addElements(elements);

    // Track the block
    const block: CanvasBlock = {
      itemId,
      elementIds,
      groupId,
      x,
      y,
      width: BLOCK_WIDTH,
      height: blockHeight,
      paletteIdx: this.blockCounter % BLOCK_PALETTES.length,
    };
    this.blocks.set(itemId, block);

    // Advance layout position
    this.nextY = y + blockHeight + BLOCK_GAP;
    this.blockCounter++;

    // Scroll to show the new block
    setTimeout(() => {
      this.handle?.scrollToContent();
    }, 100);

    return block;
  }

  // ---- Highlights ----

  /**
   * Add a visual highlight on the canvas near a content block.
   * Creates a semi-transparent colored ellipse or rectangle.
   *
   * @param itemId - The whiteboard item to highlight near
   * @param style - highlight | red | green | blue | underline
   */
  addHighlight(
    itemId: string,
    style: string
  ): string | null {
    if (!this.handle) return null;

    const block = this.blocks.get(itemId);
    if (!block) return null;

    const colors = HIGHLIGHT_COLORS[style] || HIGHLIGHT_COLORS.highlight;
    const highlightId = makeId();

    if (style === "underline") {
      this.handle.addElements([
        createRectangle({
          id: highlightId,
          x: block.x + BLOCK_PADDING,
          y: block.y + block.height - 6,
          width: block.width - BLOCK_PADDING * 2,
          height: 3,
          strokeColor: "transparent",
          backgroundColor: colors.stroke,
          fillStyle: "solid",
          strokeWidth: 0,
          roundness: { type: 3 },
        }),
      ]);
    } else {
      this.handle.addElements([
        createEllipse({
          id: highlightId,
          x: block.x - 10,
          y: block.y - 8,
          width: block.width + 20,
          height: block.height + 16,
          strokeColor: colors.stroke,
          backgroundColor: colors.bg,
          fillStyle: "solid",
          strokeWidth: 2,
          opacity: 60,
        }),
      ]);
    }

    return highlightId;
  }

  // ---- Remove ----

  /**
   * Remove a content block's canvas elements.
   * Called when remove_whiteboard_item fires.
   */
  removeBlock(itemId: string): boolean {
    if (!this.handle) return false;

    const block = this.blocks.get(itemId);
    if (!block) return false;

    const api = this.handle.getApi();
    if (!api) return false;

    const existing = api.getSceneElementsIncludingDeleted();
    const blockIdSet = new Set(block.elementIds);
    const updated = existing.map((el: { id: string; isDeleted: boolean }) =>
      blockIdSet.has(el.id) ? { ...el, isDeleted: true } : el
    );
    api.updateScene({ elements: updated });

    this.blocks.delete(itemId);
    return true;
  }

  // ---- Reconciliation ----

  /**
   * Reconcile the bridge's tracked blocks with the actual canvas scene.
   *
   * Checks each tracked block's elements against the current scene.
   * If ALL elements of a block have been deleted (via Excalidraw UI —
   * eraser, delete key, etc.), the block is pruned from the bridge.
   *
   * This fixes the issue where the AI still "sees" canvas blocks that
   * the user manually deleted, because the bridge's blockMap was stale.
   *
   * @returns Array of itemIds that were removed from tracking
   */
  reconcileWithScene(): string[] {
    if (!this.handle) return [];

    const api = this.handle.getApi();
    if (!api) return [];

    // Get all non-deleted element IDs currently on the scene
    const sceneElements = api.getSceneElements() as { id: string }[];
    const liveIds = new Set(sceneElements.map((el) => el.id));

    const removedItemIds: string[] = [];

    for (const [itemId, block] of this.blocks) {
      // Check how many of this block's elements are still alive
      const aliveCount = block.elementIds.filter((id) => liveIds.has(id)).length;

      // If ALL elements are gone, the user deleted the entire block
      if (aliveCount === 0) {
        removedItemIds.push(itemId);
      }
    }

    // Prune dead blocks from tracking
    for (const itemId of removedItemIds) {
      this.blocks.delete(itemId);
      console.log(`[CanvasBridge] Reconciled: block "${itemId}" removed by user`);
    }

    return removedItemIds;
  }

  // ---- Clear ----

  /** Clear all AI content from the canvas (user drawings are preserved). */
  clearAllBlocks() {
    if (!this.handle) return;

    const api = this.handle.getApi();
    if (!api) return;

    // Collect all block element IDs
    const allBlockIds = new Set<string>();
    for (const block of this.blocks.values()) {
      for (const id of block.elementIds) {
        allBlockIds.add(id);
      }
    }

    if (allBlockIds.size === 0) {
      this.reset();
      return;
    }

    // Mark block elements as deleted, keep user drawings
    const existing = api.getSceneElementsIncludingDeleted();
    const updated = existing.map((el: { id: string; isDeleted: boolean }) =>
      allBlockIds.has(el.id) ? { ...el, isDeleted: true } : el
    );
    api.updateScene({ elements: updated });

    this.reset();
  }

  /** Wipe the entire canvas (AI + user drawings). */
  clearAll() {
    this.handle?.clear();
    this.reset();
  }

  // ---- Snapshot ----

  /**
   * Export the canvas as a PNG blob for sending to Gemini.
   */
  async snapshot(): Promise<Blob | null> {
    return this.handle?.exportToBlob() ?? null;
  }

  // ---- Queries ----

  /** Get the canvas block info for a whiteboard item. */
  getBlock(itemId: string): CanvasBlock | undefined {
    return this.blocks.get(itemId);
  }

  /** Get all tracked blocks. */
  getAllBlocks(): CanvasBlock[] {
    return Array.from(this.blocks.values());
  }

  /** Total number of AI content blocks on canvas. */
  get blockCount(): number {
    return this.blocks.size;
  }
}

// -----------------------------------------------
// Markdown → plain text
// -----------------------------------------------

/**
 * Strip markdown/LaTeX syntax to produce clean text for canvas display.
 * Not a full parser — handles the common patterns ALISA generates.
 */
export function stripMarkdown(md: string): string {
  let text = md;

  text = text.replace(/!\[([^\]]*)\]\([^)]+\)/g, "[$1 image]");
  text = text.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
  text = text.replace(/<image-link>.*?<\/image-link>/g, "[image]");
  text = text.replace(/<[^>]+>/g, "");
  text = text.replace(/\$\$[\s\S]+?\$\$/g, "[equation]");
  text = text.replace(/\$([^$\n]+?)\$/g, "$1");
  text = text.replace(/```(\w+)?\n[\s\S]*?```/g, (_, lang) =>
    lang ? `[${lang} code]` : "[code]"
  );
  text = text.replace(/`([^`]+)`/g, "$1");
  text = text.replace(/```mermaid[\s\S]*?```/g, "[diagram]");
  text = text.replace(/^#{1,6}\s+/gm, "");
  text = text.replace(/\*\*(.+?)\*\*/g, "$1");
  text = text.replace(/\*(.+?)\*/g, "$1");
  text = text.replace(/==(.+?)==/g, "$1");
  text = text.replace(/^---$/gm, "");
  text = text.replace(/^\d+\.\s+/gm, "• ");
  text = text.replace(/^[-*]\s+/gm, "• ");
  text = text.replace(/\{\{input:[^}]+\}\}/g, "[___]");
  text = text.replace(/\n{3,}/g, "\n\n");

  return text.trim();
}

// -----------------------------------------------
// Text wrapping
// -----------------------------------------------

function wrapText(text: string, maxChars: number, maxLines: number): string {
  const inputLines = text.split("\n");
  const outputLines: string[] = [];

  for (const line of inputLines) {
    if (outputLines.length >= maxLines) break;

    if (line.length <= maxChars) {
      outputLines.push(line);
      continue;
    }

    const words = line.split(/\s+/);
    let current = "";
    for (const word of words) {
      if (outputLines.length >= maxLines) break;
      if (current.length + word.length + 1 > maxChars && current.length > 0) {
        outputLines.push(current);
        current = word;
      } else {
        current = current ? `${current} ${word}` : word;
      }
    }
    if (current && outputLines.length < maxLines) {
      outputLines.push(current);
    }
  }

  if (outputLines.length >= maxLines && inputLines.length > outputLines.length) {
    outputLines[maxLines - 1] = outputLines[maxLines - 1].slice(0, maxChars - 3) + "...";
  }

  return outputLines.join("\n");
}