"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * Plays a Lottie animation from /public with the light lottie-web player, loaded on demand.
 * `fallback` shows while the player loads and if it fails; people who ask for reduced motion get the `still` frame.
 * Decorative only: hidden from assistive technology.
 */
export function Lottie({
  src,
  still = 0,
  loop = true,
  fallback,
  className,
}: {
  src: string;
  /** Frame shown, without playing, when motion is reduced. */
  still?: number;
  loop?: boolean;
  fallback?: ReactNode;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");

  useEffect(() => {
    let alive = true;
    let anim: { destroy: () => void } | null = null;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    (async () => {
      try {
        const [{ default: lottie }, res] = await Promise.all([import("lottie-web/build/player/lottie_light"), fetch(src)]);
        if (!res.ok) throw new Error(`Animation ${res.status}`);
        const animationData = await res.json();
        if (!alive || !box.current) return;
        const a = lottie.loadAnimation({
          container: box.current, renderer: "svg", loop: loop && !reduce, autoplay: !reduce, animationData,
          rendererSettings: { preserveAspectRatio: "xMidYMid meet" },
        });
        anim = a;
        if (reduce) a.goToAndStop(still, true);
        a.addEventListener("DOMLoaded", () => alive && setState("ready"));
        a.addEventListener("data_failed", () => alive && setState("failed"));
      } catch {
        if (alive) setState("failed");
      }
    })();
    return () => {
      alive = false;
      anim?.destroy();
    };
  }, [src, still, loop]);

  return (
    <div className={cn("relative", className)} aria-hidden>
      <div ref={box} className={cn("absolute inset-0 transition-opacity duration-500", state === "ready" ? "opacity-100" : "opacity-0")} />
      {state !== "ready" && fallback && (
        <div className={cn("absolute inset-0 transition-opacity", state === "loading" && "opacity-70")}>{fallback}</div>
      )}
    </div>
  );
}
