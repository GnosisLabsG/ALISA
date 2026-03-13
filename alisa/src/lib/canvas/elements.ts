// src/lib/canvas/elements.ts
//
// Factory helpers for creating well-formed Excalidraw elements.
//
// Excalidraw expects a specific element shape with many required fields.
// Rather than importing from @excalidraw/excalidraw (which has SSR issues
// and version coupling), we generate elements directly with sensible defaults.
//
// These elements are passed to CanvasHandle.addElements() which calls
// Excalidraw's updateScene() — Excalidraw normalizes and fills in anything
// we may have missed.

// -----------------------------------------------
// ID & seed generation
// -----------------------------------------------

export function makeId(): string {
  return (
    Math.random().toString(36).slice(2, 10) +
    Math.random().toString(36).slice(2, 6)
  );
}

function makeSeed(): number {
  return Math.floor(Math.random() * 2147483647);
}

// -----------------------------------------------
// Base element properties (shared by all types)
// -----------------------------------------------

export interface BaseElementProps {
  id?: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  strokeColor?: string;
  backgroundColor?: string;
  fillStyle?: string;
  strokeWidth?: number;
  roughness?: number;
  opacity?: number;
  groupIds?: string[];
  locked?: boolean;
  roundness?: { type: number } | null;
}

function base(overrides: Record<string, unknown> = {}) {
  return {
    id: makeId(),
    version: 1,
    versionNonce: makeSeed(),
    seed: makeSeed(),
    isDeleted: false,
    fillStyle: "solid" as const,
    strokeWidth: 1,
    strokeStyle: "solid" as const,
    roughness: 0, // Clean lines — matches ALISA's modern aesthetic
    opacity: 100,
    angle: 0,
    groupIds: [] as string[],
    frameId: null,
    roundness: null as { type: number } | null,
    boundElements: null,
    updated: Date.now(),
    link: null,
    locked: false,
    ...overrides,
  };
}

// -----------------------------------------------
// Rectangle
// -----------------------------------------------

export interface RectangleOpts extends BaseElementProps {
  type?: "rectangle";
}

export function createRectangle(opts: RectangleOpts) {
  return {
    ...base({
      id: opts.id,
      groupIds: opts.groupIds,
      locked: opts.locked,
    }),
    type: "rectangle" as const,
    x: opts.x,
    y: opts.y,
    width: opts.width ?? 400,
    height: opts.height ?? 200,
    strokeColor: opts.strokeColor ?? "#e9d5ff",
    backgroundColor: opts.backgroundColor ?? "#faf5ff",
    fillStyle: opts.fillStyle ?? "solid",
    strokeWidth: opts.strokeWidth ?? 1,
    roughness: opts.roughness ?? 0,
    opacity: opts.opacity ?? 100,
    roundness: opts.roundness ?? { type: 3 },
  };
}

// -----------------------------------------------
// Text
// -----------------------------------------------

export interface TextOpts extends BaseElementProps {
  text: string;
  fontSize?: number;
  fontFamily?: number; // 1=Virgil(hand-drawn), 2=Helvetica, 3=Cascadia(mono)
  textAlign?: "left" | "center" | "right";
  verticalAlign?: "top" | "middle";
  lineHeight?: number;
  containerId?: string | null;
}

export function createText(opts: TextOpts) {
  const fontSize = opts.fontSize ?? 16;
  const lineHeight = opts.lineHeight ?? 1.35;
  const fontFamily = opts.fontFamily ?? 2; // Helvetica

  // Estimate dimensions from text content
  const lines = opts.text.split("\n");
  const maxLineLen = Math.max(...lines.map((l) => l.length));
  const charWidth = fontSize * 0.55; // approximate
  const estWidth = opts.width ?? Math.min(Math.max(maxLineLen * charWidth, 100), 560);
  const estHeight = opts.height ?? lines.length * fontSize * lineHeight + 8;

  return {
    ...base({
      id: opts.id,
      groupIds: opts.groupIds,
      locked: opts.locked,
    }),
    type: "text" as const,
    x: opts.x,
    y: opts.y,
    width: estWidth,
    height: estHeight,
    text: opts.text,
    fontSize,
    fontFamily,
    textAlign: opts.textAlign ?? "left",
    verticalAlign: opts.verticalAlign ?? "top",
    strokeColor: opts.strokeColor ?? "#1e1e1e",
    backgroundColor: opts.backgroundColor ?? "transparent",
    fillStyle: "solid" as const,
    strokeWidth: 0,
    roughness: 0,
    opacity: opts.opacity ?? 100,
    lineHeight,
    containerId: opts.containerId ?? null,
    originalText: opts.text,
    autoResize: true,
  };
}

// -----------------------------------------------
// Line / Arrow
// -----------------------------------------------

export interface ArrowOpts extends BaseElementProps {
  points: [number, number][];
  type?: "arrow" | "line";
}

export function createArrow(opts: ArrowOpts) {
  return {
    ...base({
      id: opts.id,
      groupIds: opts.groupIds,
      locked: opts.locked,
    }),
    type: (opts.type ?? "arrow") as "arrow" | "line",
    x: opts.x,
    y: opts.y,
    width: opts.width ?? 200,
    height: opts.height ?? 0,
    points: opts.points,
    strokeColor: opts.strokeColor ?? "#7c3aed",
    backgroundColor: "transparent",
    fillStyle: "solid" as const,
    strokeWidth: opts.strokeWidth ?? 2,
    roughness: 0,
    opacity: opts.opacity ?? 100,
    roundness: { type: 2 },
    startBinding: null,
    endBinding: null,
    lastCommittedPoint: null,
    startArrowhead: null,
    endArrowhead: opts.type === "line" ? null : "arrow",
  };
}

// -----------------------------------------------
// Ellipse (for highlight circles)
// -----------------------------------------------

export interface EllipseOpts extends BaseElementProps {
  type?: "ellipse";
}

export function createEllipse(opts: EllipseOpts) {
  return {
    ...base({
      id: opts.id,
      groupIds: opts.groupIds,
      locked: opts.locked,
    }),
    type: "ellipse" as const,
    x: opts.x,
    y: opts.y,
    width: opts.width ?? 100,
    height: opts.height ?? 60,
    strokeColor: opts.strokeColor ?? "#7c3aed",
    backgroundColor: opts.backgroundColor ?? "transparent",
    fillStyle: opts.fillStyle ?? "solid",
    strokeWidth: opts.strokeWidth ?? 2,
    roughness: 0,
    opacity: opts.opacity ?? 100,
    roundness: { type: 2 },
  };
}

// -----------------------------------------------
// Freedraw (for AI-drawn annotations)
// -----------------------------------------------

export interface FreedrawOpts extends BaseElementProps {
  points: [number, number, number][]; // [x, y, pressure]
  simulatePressure?: boolean;
}

export function createFreedraw(opts: FreedrawOpts) {
  return {
    ...base({
      id: opts.id,
      groupIds: opts.groupIds,
      locked: opts.locked,
    }),
    type: "freedraw" as const,
    x: opts.x,
    y: opts.y,
    width: opts.width ?? 200,
    height: opts.height ?? 200,
    points: opts.points,
    pressures: opts.points.map((p) => p[2] ?? 0.5),
    simulatePressure: opts.simulatePressure ?? true,
    strokeColor: opts.strokeColor ?? "#7c3aed",
    backgroundColor: "transparent",
    fillStyle: "solid" as const,
    strokeWidth: opts.strokeWidth ?? 2,
    roughness: 0,
    opacity: opts.opacity ?? 100,
  };
}