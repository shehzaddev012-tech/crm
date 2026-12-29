"use client";

import { useEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";

/** Original Lottie asset (public/animations/folder-docs.json): a folder, three documents rising and floating, a success badge. 60fps, 6s loop. */
const SRC = "/animations/folder-docs.json";
/** A frame with the documents raised and the check showing, used when motion is reduced. */
const STILL_FRAME = 180;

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

/** Same drawing as the animation's still frame, in plain SVG: shown while the player loads or if it fails. */
function StaticFolder({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 320 260" className={className}>
      <defs>
        <linearGradient id="sf-front" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#3B82F6" />
          <stop offset="1" stopColor="#1D4ED8" />
        </linearGradient>
        <linearGradient id="sf-back" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#1D4ED8" />
          <stop offset="1" stopColor="#1E3A8A" />
        </linearGradient>
        <linearGradient id="sf-ok" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#34D399" />
          <stop offset="1" stopColor="#059669" />
        </linearGradient>
      </defs>
      <ellipse cx="160" cy="246" rx="100" ry="8" fill="#1E3A8A" opacity="0.14" />
      <rect x="82" y="96" width="70" height="26" rx="9" fill="#1D4ED8" />
      <rect x="68" y="118" width="184" height="116" rx="14" fill="url(#sf-back)" />
      <g transform="rotate(-11 114 98)">
        <rect x="82" y="57" width="64" height="82" rx="9" fill="#fff" stroke="#D5DEEA" strokeWidth="1.5" />
        <rect x="93" y="66" width="22" height="6" rx="3" fill="#3B82F6" />
        <circle cx="102" cy="88" r="8" fill="#3B82F6" opacity="0.35" />
        <path d="M114 84h20M114 92h14M94 106h40M94 115h30M94 124h40" stroke="#DCE4EF" strokeWidth="3.5" strokeLinecap="round" />
      </g>
      <g transform="rotate(11 206 98)">
        <rect x="174" y="57" width="64" height="82" rx="9" fill="#fff" stroke="#D5DEEA" strokeWidth="1.5" />
        <rect x="185" y="66" width="22" height="6" rx="3" fill="#60A5FA" />
        <path d="M186 86h38M186 96h26" stroke="#DCE4EF" strokeWidth="3.5" strokeLinecap="round" />
        <rect x="188" y="112" width="8" height="12" rx="2" fill="#60A5FA" />
        <rect x="200" y="108" width="8" height="20" rx="2" fill="#60A5FA" transform="translate(0 -4)" />
        <rect x="212" y="100" width="8" height="28" rx="2" fill="#2563EB" />
      </g>
      <rect x="128" y="43" width="64" height="82" rx="9" fill="#fff" stroke="#D5DEEA" strokeWidth="1.5" />
      <rect x="139" y="52" width="22" height="6" rx="3" fill="#2563EB" />
      <path d="M140 70h40M140 80h40M140 90h40M140 100h24" stroke="#DCE4EF" strokeWidth="3.5" strokeLinecap="round" />
      <rect x="68" y="138" width="184" height="96" rx="14" fill="url(#sf-front)" />
      <rect x="78" y="141" width="164" height="3" rx="1.5" fill="#93C5FD" opacity="0.55" />
      <rect x="90" y="160" width="44" height="8" rx="4" fill="#fff" opacity="0.28" />
      <circle cx="246" cy="64" r="18" fill="url(#sf-ok)" />
      <path d="M238 64l5.5 5.5L255 57.5" stroke="#fff" strokeWidth="4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
