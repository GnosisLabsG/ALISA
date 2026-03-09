"use client";

import { useEffect, useRef, useCallback } from "react";

// Detect mobile/low-power devices — skip WebGL entirely
function isMobileDevice(): boolean {
  if (typeof window === "undefined") return false;
  // Check touch points + screen width as a heuristic
  const hasTouch = navigator.maxTouchPoints > 0;
  const isNarrow = window.innerWidth < 768;
  // Also check for low device memory (Chrome only, but helpful)
  const lowMemory = (navigator as { deviceMemory?: number }).deviceMemory !== undefined
    && (navigator as { deviceMemory?: number }).deviceMemory! <= 4;
  return (hasTouch && isNarrow) || lowMemory;
}

export function VantaFog() {
  const ref = useRef<HTMLDivElement>(null);
  const effectRef = useRef<unknown>(null);
  const isMobile = useRef(false);

  // Expose a way for parent to destroy the effect (when session starts)
  const destroyEffect = useCallback(() => {
    if (effectRef.current) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (effectRef.current as any)?.destroy();
      effectRef.current = null;
    }
  }, []);

  useEffect(() => {
    isMobile.current = isMobileDevice();

    // Skip WebGL on mobile — use pure CSS gradient instead
    if (isMobile.current) {
      console.log("[VantaFog] Mobile detected — skipping WebGL, using CSS fallback");
      return;
    }

    let cancelled = false;

    (async () => {
      try {
        const THREE = await import("three");
        // @ts-expect-error — vanta has no type declarations
        const { default: FOG } = await import("vanta/dist/vanta.fog.min");

        if (cancelled || !ref.current) return;

        effectRef.current = FOG({
          el: ref.current,
          THREE,
          mouseControls: true,
          touchControls: false, // Disable on touch — saves CPU
          gyroControls: false,
          minHeight: 200,
          minWidth: 200,
          highlightColor: 0xc4b5fd,
          midtoneColor: 0xe9d5ff,
          lowlightColor: 0xfda4af,
          baseColor: 0xf8f7ff,
          blurFactor: 0.6,
          speed: 1.0,
          zoom: 0.8,
        });
      } catch (err) {
        console.warn("[VantaFog] Failed to initialize:", err);
      }
    })();

    return () => {
      cancelled = true;
      destroyEffect();
    };
  }, [destroyEffect]);

  // Listen for a custom event to destroy the effect when session starts.
  // This frees GPU/CPU for audio processing.
  useEffect(() => {
    const handleSessionStart = () => {
      console.log("[VantaFog] Session starting — destroying WebGL effect");
      destroyEffect();
    };

    window.addEventListener("alisa:session-start", handleSessionStart);
    return () => {
      window.removeEventListener("alisa:session-start", handleSessionStart);
    };
  }, [destroyEffect]);

  return (
    <>
      <div
        ref={ref}
        className="fixed inset-0 -z-10"
        style={{
          // CSS fallback gradient — always set, visible when WebGL is off
          background:
            "linear-gradient(135deg, #f8f7ff 0%, #ede9fe 30%, #fce7f3 60%, #f8f7ff 100%)",
        }}
      />
      {/* Noise texture overlay */}
      <div
        className="pointer-events-none fixed inset-0 -z-[5] opacity-40"
        style={{
          backgroundImage: "url(/noise.webp)",
          backgroundRepeat: "repeat",
          backgroundSize: "10%",
        }}
      />
    </>
  );
}