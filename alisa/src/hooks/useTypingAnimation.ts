// src/hooks/useTypingAnimation.ts
//
// Progressive text reveal hook for the whiteboard.
//
// Streams characters at a configurable speed, but is "block-aware":
// when it encounters a special block ($$LaTeX$$, ```code```,
// ![image](url), {{input:id:placeholder}}), it buffers until
// the block is complete, then releases it all at once.

"use client";

import { useEffect, useRef, useState } from "react";

interface TypingOptions {
  speed?: number;
  enabled?: boolean;
}

interface TypingResult {
  displayed: string;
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

  // Input zones: {{input:id:placeholder}}
  if (text.startsWith("{{input:", pos)) {
    const close = text.indexOf("}}", pos + 8);
    if (close !== -1) return close + 2;
  }

  return -1;
}

/**
 * Determine how many characters to advance from `currentPos`.
 */
function getNextChunk(text: string, currentPos: number): number {
  const blockEnd = findBlockEnd(text, currentPos);
  if (blockEnd !== -1) {
    return blockEnd - currentPos;
  }

  // Inline math $...$
  if (text[currentPos] === "$" && text[currentPos + 1] !== "$") {
    const close = text.indexOf("$", currentPos + 1);
    if (close !== -1 && !text.substring(currentPos + 1, close).includes("\n")) {
      return close + 1 - currentPos;
    }
  }

  // Normal text — grab multiple characters per tick
  // Stop at newlines or before a special delimiter
  const maxChars = 3;
  let end = currentPos + 1;
  while (end < currentPos + maxChars && end < text.length) {
    const ch = text[end];
    if (ch === "$" || ch === "`" || ch === "!" || ch === "\n" || ch === "{") break;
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

  useEffect(() => {
    setTargetText(text);
  }, [text]);

  useEffect(() => {
    const currentlyShown = targetText.slice(0, posRef.current);
    if (!text.startsWith(currentlyShown) || posRef.current > text.length) {
      setPos(0);
      posRef.current = 0;
    }
  }, [text, targetText]);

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

  useEffect(() => {
    posRef.current = pos;
  }, [pos]);

  const isAnimating = enabled && pos < targetText.length;
  const displayed = enabled ? targetText.slice(0, pos) : targetText;

  return { displayed, isAnimating };
}