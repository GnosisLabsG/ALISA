// src/components/session/whiteboard/index.ts

// New interactive whiteboard (Excalidraw canvas + AI notes)
export { InteractiveWhiteboard } from "./InteractiveWhiteboard";

// Canvas primitives
export { ExcalidrawCanvas } from "./canvas";
export type { CanvasHandle, InteractiveCanvasProps } from "./canvas";

// Original scroll-based whiteboard (still used inside InteractiveWhiteboard's AI notes panel)
export { Whiteboard } from "./Whiteboard";
export { UnifiedMarkdownRenderer } from "./UnifiedMarkdownRenderer";
export { MermaidRenderer } from "./MermaidRenderer";

// Legacy renderers — kept for backward compatibility
export { LatexRenderer } from "./LatexRenderer";
export { ImageRenderer } from "./ImageRenderer";
export { TableRenderer } from "./TableRenderer";
export { CodeRenderer } from "./CodeRenderer";
export { StepsRenderer } from "./StepsRenderer";
export { TextRenderer } from "./TextRenderer";