/** Commercial buildings at dusk with lit windows: decorative art for the sign-in brand panel. */

interface Tower { x: number; w: number; h: number; cols: number; tone: string; lit: number }

const BASE = 320;
const TOWERS: Tower[] = [
  { x: 6, w: 70, h: 150, cols: 4, tone: "#0F1B33", lit: 0.25 },
  { x: 84, w: 92, h: 250, cols: 5, tone: "#13233F", lit: 0.45 },
  { x: 184, w: 64, h: 190, cols: 3, tone: "#0E1A31", lit: 0.3 },
  { x: 256, w: 116, h: 290, cols: 6, tone: "#16294A", lit: 0.55 },
  { x: 380, w: 78, h: 210, cols: 4, tone: "#10203B", lit: 0.35 },
  { x: 466, w: 88, h: 160, cols: 4, tone: "#0D182D", lit: 0.25 },
];

/** Deterministic "random" so server and client render the same windows. */
const lit = (i: number, j: number, share: number) => ((i * 73 + j * 151) % 100) / 100 < share;

export function SkylineArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 560 330" className={className} aria-hidden preserveAspectRatio="xMidYMax meet">
      <defs>
        <radialGradient id="sky-glow" cx="0.5" cy="1" r="0.5">
          <stop offset="0" stopColor="#2563EB" stopOpacity="0.4" />
          <stop offset="1" stopColor="#2563EB" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="glass" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#fff" stopOpacity="0.07" />
          <stop offset="0.5" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0.55" stopColor="#070C18" stopOpacity="0" />
          <stop offset="1" stopColor="#070C18" stopOpacity="1" />
        </linearGradient>
      </defs>
      <rect x="0" y="110" width="560" height="220" fill="url(#sky-glow)" />
      {TOWERS.map((t, i) => {
        const top = BASE - t.h;
        const gap = 7;
        const cw = (t.w - gap * (t.cols + 1)) / t.cols;
        const rows = Math.floor((t.h - 24) / 16);
        return (
          <g key={i}>
            <rect x={t.x} y={top} width={t.w} height={t.h} fill={t.tone} />
            <rect x={t.x} y={top} width={t.w} height={t.h} fill="url(#glass)" />
            <rect x={t.x} y={top} width={t.w} height="3" fill="#60A5FA" opacity="0.5" />
            {Array.from({ length: rows }).map((_, r) =>
              Array.from({ length: t.cols }).map((__, c) => (
                <rect
                  key={`${r}-${c}`}
                  x={t.x + gap + c * (cw + gap)}
                  y={top + 14 + r * 16}
                  width={cw}
                  height="8"
                  rx="1"
                  fill={lit(r + i, c, t.lit) ? "#93C5FD" : "#1E3A5F"}
                  opacity={lit(r + i, c, t.lit) ? 0.85 : 0.5}
                />
              )),
            )}
          </g>
        );
      })}
      <rect x="0" y={BASE} width="560" height="10" fill="#0A1426" />
      <rect x="0" y="0" width="560" height="330" fill="url(#fade)" />
    </svg>
  );
}
