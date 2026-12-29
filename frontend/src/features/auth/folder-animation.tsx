"use client";

import { useEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";

/** Original Lottie asset (public/animations/folder-docs.json): a folder, two floating documents and a check badge. */
const SRC = "/animations/folder-docs.json";
/** A frame with the documents raised and the check showing, used when motion is reduced. */
const STILL_FRAME = 70;

/**
 * Folder-and-documents animation for the sign-in card. The light Lottie player loads in the background;
 * a static drawing stands in while it loads or if it fails, and reduced-motion users get a still frame.
 */
export function FolderAnimation({ className }: { className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");

  useEffect(() => {
    let alive = true;
    let anim: { destroy: () => void } | null = null;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    (async () => {
      try {
        const [{ default: lottie }, res] = await Promise.all([import("lottie-web/build/player/lottie_light"), fetch(SRC)]);
        if (!res.ok) throw new Error(`Animation ${res.status}`);
        const animationData = await res.json();
        if (!alive || !box.current) return;
        const a = lottie.loadAnimation({
          container: box.current, renderer: "svg", loop: !reduce, autoplay: !reduce, animationData,
          rendererSettings: { preserveAspectRatio: "xMidYMid meet" },
        });
        anim = a;
        if (reduce) a.goToAndStop(STILL_FRAME, true);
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
  }, []);

  return (
    <div className={cn("relative", className)} aria-hidden>
      <div ref={box} className={cn("absolute inset-0 transition-opacity duration-500", state === "ready" ? "opacity-100" : "opacity-0")} />
      {state !== "ready" && <StaticFolder className={cn("absolute inset-0 transition-opacity", state === "loading" && "opacity-70")} />}
    </div>
  );
}

/** Same drawing as the animation's still frame, in plain SVG. */
function StaticFolder({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 240 200" className={className}>
      <ellipse cx="120" cy="182" rx="75" ry="7" fill="#1E3A8A" opacity="0.12" />
      <rect x="57" y="65" width="46" height="18" rx="6" fill="#1E40AF" />
      <rect x="54" y="83" width="132" height="86" rx="10" fill="#1E40AF" />
      <g transform="rotate(-6 100 80)">
        <rect x="76" y="49" width="48" height="62" rx="6" fill="#fff" stroke="#CBD5E1" strokeWidth="1.5" />
        <rect x="84" y="55" width="14" height="5" rx="2.5" fill="#2563EB" />
        <path d="M84 66h16M84 76h32M84 86h32M84 96h32" stroke="#CBD5E1" strokeWidth="3" strokeLinecap="round" />
      </g>
      <g transform="rotate(9 142 84)">
        <rect x="118" y="53" width="48" height="62" rx="6" fill="#fff" stroke="#CBD5E1" strokeWidth="1.5" />
        <rect x="126" y="59" width="14" height="5" rx="2.5" fill="#60A5FA" />
        <path d="M126 70h16M126 80h32M126 90h32M126 100h32" stroke="#CBD5E1" strokeWidth="3" strokeLinecap="round" />
      </g>
      <rect x="54" y="96" width="132" height="72" rx="10" fill="#2563EB" />
      <rect x="60" y="100" width="120" height="4" rx="2" fill="#60A5FA" opacity="0.7" />
      <circle cx="178" cy="52" r="19" fill="#10B981" opacity="0.18" />
      <circle cx="178" cy="52" r="15" fill="#10B981" />
      <path d="M171 52l5 5 10-11" stroke="#fff" strokeWidth="3.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
