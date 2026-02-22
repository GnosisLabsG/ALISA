// src/components/session/whiteboard/Whiteboard.tsx

"use client";

import type { WhiteboardContent } from "@/hooks/useLiveSession.types";
import { LatexRenderer } from "./LatexRenderer";
import { ImageRenderer } from "./ImageRenderer";
import { TableRenderer } from "./TableRenderer";
import { CodeRenderer } from "./CodeRenderer";
import { StepsRenderer } from "./StepsRenderer";

interface WhiteboardProps {
  content: WhiteboardContent;
}

export function Whiteboard({ content }: WhiteboardProps) {
  switch (content.contentType) {
    case "latex":
      return <LatexRenderer content={content.content} title={content.title} />;
    case "image":
      return <ImageRenderer content={content.content} title={content.title} />;
    case "table":
      return <TableRenderer content={content.content} title={content.title} />;
    case "code":
      return <CodeRenderer content={content.content} title={content.title} />;
    case "steps":
      return <StepsRenderer content={content.content} title={content.title} />;
    default:
      return (
        <p className="text-sm text-zinc-500">{content.content}</p>
      );
  }
}