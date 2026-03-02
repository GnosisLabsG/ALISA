// src/hooks/useTypingAnimation.ts
//
// Progressive text reveal hook for the whiteboard.
//
// Streams characters at a configurable speed, but is "block-aware":
// when it encounters a special block ($$LaTeX$$, ```code```, ![image](url)),
// it buffers until the block is complete, then releases it all at once.
// This prevents half-rendered equations or broken code fences.
//
// Usage:
//   const { displayed, isAnimating } = useTypingAnimation(fullText, { speed: 18 });

"use client";

import { useEffect, useRef, useState } from "react";

interface TypingOptions {
  /** Milliseconds per character for normal text (default: 18) */
  speed?: number;
  /** Whether to animate at all (default: true) */
  enabled?: boolean;
}

interface TypingResult {
  /** The portion of text to display right now */
  displayed: string;
  /** Whether the animation is still in progress */
  isAnimating: boolean;
}

/**
 * Find the end of a special block starting at `pos`.
 * Returns the index AFTER the closing delimiter, or -1 if not found.
 */
function findBlockEnd(text: string, pos: number): number {
  // Display math: $$...$$
  if (text.startsWith("$$", pos)) {
    const close = text.indexOf("$$", pos + 2);
    if (close !== -1) return close + 2;
  }

  // Fenced code block: ```...```
  if (text.startsWith("```", pos)) {
    const close = text.indexOf("```", pos + 3);
    if (close !== -1) return close + 3;
  }

  // Image: ![...](...)
  if (text.startsWith("![", pos)) {
    const parenOpen = text.indexOf("](", pos);
    if (parenOpen !== -1) {
      const parenClose = text.indexOf(")", parenOpen + 2);
      if (parenClose !== -1) return parenClose + 1;
    }
  }

  return -1;
}

/**
 * Determine how many characters to advance from `currentPos`.
 * For normal text: 1 character.
 * For special blocks: jump to end of the entire block.
 */
function getNextChunk(text: string, currentPos: number): number {
  const blockEnd = findBlockEnd(text, currentPos);
  if (blockEnd !== -1) {
    // Release the entire block at once
    return blockEnd - currentPos;
  }

  // Inline math $...$: if we hit a lone $, skip to closing $
  if (text[currentPos] === "$" && text[currentPos + 1] !== "$") {
    const close = text.indexOf("$", currentPos + 1);
    if (close !== -1 && !text.substring(currentPos + 1, close).includes("\n")) {
      return close + 1 - currentPos;
    }
  }

  // Normal text — grab multiple characters per tick for faster feel
  // Stop at newlines or before a special delimiter so blocks still land cleanly
  const maxChars = 3;
  let end = currentPos + 1;
  while (end < currentPos + maxChars && end < text.length) {
    const ch = text[end];
    if (ch === "$" || ch === "`" || ch === "!" || ch === "\n") break;
    end++;
  }
  return end - currentPos;
}

export function useTypingAnimation(
  text: string,
  options: TypingOptions = {}
): TypingResult {
  const { speed = 18, enabled = true } = options;

  const [pos, setPos] = useState(0);
  const [targetText, setTargetText] = useState(text);
  const rafRef = useRef<number | null>(null);
  const lastTickRef = useRef(0);
  const posRef = useRef(0);

  // When text changes, update target and keep current position
  // (so appended content streams from where we left off)
  useEffect(() => {
    setTargetText(text);
  }, [text]);

  // Reset position when we get completely new content
  // (detected by the new text not starting with what we've shown)
  useEffect(() => {
    const currentlyShown = targetText.slice(0, posRef.current);
    if (!text.startsWith(currentlyShown) || posRef.current > text.length) {
      setPos(0);
      posRef.current = 0;
    }
  }, [text, targetText]);

  // Animation loop
  useEffect(() => {
    if (!enabled) {
      setPos(targetText.length);
      posRef.current = targetText.length;
      return;
    }

    if (posRef.current >= targetText.length) return;

    const tick = (timestamp: number) => {
      if (!lastTickRef.current) lastTickRef.current = timestamp;
      const elapsed = timestamp - lastTickRef.current;

      if (elapsed >= speed) {
        lastTickRef.current = timestamp;
        const chunk = getNextChunk(targetText, posRef.current);
        const nextPos = Math.min(posRef.current + chunk, targetText.length);
        posRef.current = nextPos;
        setPos(nextPos);
      }

      if (posRef.current < targetText.length) {
        rafRef.current = requestAnimationFrame(tick);
      }
    };

    rafRef.current = requestAnimationFrame(tick);

    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      lastTickRef.current = 0;
    };
  }, [targetText, speed, enabled]);

  // Keep ref in sync
  useEffect(() => {
    posRef.current = pos;
  }, [pos]);

  const isAnimating = enabled && pos < targetText.length;
  const displayed = enabled ? targetText.slice(0, pos) : targetText;

  return { displayed, isAnimating };
}