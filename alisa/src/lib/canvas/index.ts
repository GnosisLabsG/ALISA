// src/lib/canvas/index.ts

export { CanvasBridge, stripMarkdown } from "./bridge";
export { CanvasSnapshotEngine } from "./snapshot";
export type { SnapshotCallbacks } from "./snapshot";
export {
  makeId,
  createRectangle,
  createText,
  createArrow,
  createEllipse,
  createFreedraw,
} from "./elements";