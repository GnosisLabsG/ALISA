"use client";

import { useEffect, useRef } from "react";

export function VantaFog() {
  const ref = useRef<HTMLDivElement>(null);
  const effectRef = useRef<unknown>(null);

  useEffect(() => {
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
          touchControls: true,
          gyroControls: false,
          minHeight: 200,
          minWidth: 200,
          highlightColor: 0xc4b5fd,  // soft violet
          midtoneColor: 0xe9d5ff,    // light lavender
          lowlightColor: 0xfda4af,   // soft pink
          baseColor: 0xf8f7ff,       // pearl white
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
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (effectRef.current as any)?.destroy();
    };
  }, []);

  return (
    <>
      <div
        ref={ref}
        className="fixed inset-0 -z-10"
        style={{ background: "#f8f7ff" }}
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