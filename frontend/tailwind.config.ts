import type { Config } from "tailwindcss";

const v = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      borderRadius: { sm: "3px", DEFAULT: "5px", md: "7px", lg: "10px", xl: "12px", "2xl": "16px" },
      colors: {
        canvas: v("canvas"),
        surface: v("surface"),
        subtle: v("subtle"),
        muted: v("muted"),
        line: v("line"),
        "line-strong": v("line-strong"),
        ink: v("ink"),
        "ink-2": v("ink-2"),
        "ink-3": v("ink-3"),
        accent: { DEFAULT: v("accent"), soft: v("accent-soft"), ink: v("accent-ink") },
        positive: { DEFAULT: v("positive"), soft: v("positive-soft") },
        caution: { DEFAULT: v("caution"), soft: v("caution-soft") },
        negative: { DEFAULT: v("negative"), soft: v("negative-soft") },
        brass: v("brass"),
        side: v("side"),
        info: { DEFAULT: v("info"), soft: v("info-soft") },
        // Brand blues (the accent token is the same electric blue) and the deep navy of the header and sign-in panel.
        electric: { DEFAULT: "rgb(37 99 235 / <alpha-value>)", deep: "rgb(29 78 216 / <alpha-value>)", light: "rgb(96 165 250 / <alpha-value>)" },
        navy: { DEFAULT: "rgb(7 12 24 / <alpha-value>)", 2: "rgb(13 22 42 / <alpha-value>)" },
      },
      fontFamily: {
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        display: ["var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "monospace"],
      },
      fontSize: {
        "2xs": ["11px", "16px"],
        xs: ["12px", "16px"],
        sm: ["13px", "20px"],
        base: ["14px", "22px"],
      },
      boxShadow: {
        card: "0 1px 2px rgb(15 23 42 / 0.04), 0 1px 3px -1px rgb(15 23 42 / 0.04)",
        lift: "0 1px 2px rgb(15 23 42 / 0.04), 0 12px 28px -12px rgb(30 58 138 / 0.18)",
        pop: "0 8px 24px -6px rgb(16 24 40 / 0.16), 0 2px 6px -2px rgb(16 24 40 / 0.08)",
        sheet: "-12px 0 32px -12px rgb(16 24 40 / 0.18)",
      },
      keyframes: {
        "fade-in": { from: { opacity: "0" }, to: { opacity: "1" } },
        "pop-in": { from: { opacity: "0", transform: "translateY(-2px) scale(0.98)" }, to: { opacity: "1", transform: "none" } },
        "slide-in": { from: { transform: "translateX(24px)", opacity: "0" }, to: { transform: "none", opacity: "1" } },
        "slide-up": { from: { transform: "translate(-50%, 12px)", opacity: "0" }, to: { transform: "translate(-50%, 0)", opacity: "1" } },
        progress: { "0%": { transform: "translateX(-100%)" }, "100%": { transform: "translateX(250%)" } },
        rise: { from: { opacity: "0", transform: "translateY(14px)" }, to: { opacity: "1", transform: "none" } },
        drift: { "0%, 100%": { transform: "translate3d(0, 0, 0) scale(1)" }, "50%": { transform: "translate3d(3%, -4%, 0) scale(1.08)" } },
        shake: { "0%, 100%": { transform: "none" }, "25%": { transform: "translateX(-4px)" }, "75%": { transform: "translateX(4px)" } },
        "page-in": { from: { opacity: "0", transform: "translateY(8px)" }, to: { opacity: "1", transform: "none" } },
      },
      animation: {
        "fade-in": "fade-in 120ms ease-out",
        "pop-in": "pop-in 120ms ease-out",
        "slide-in": "slide-in 180ms cubic-bezier(0.16, 1, 0.3, 1)",
        "slide-up": "slide-up 180ms cubic-bezier(0.16, 1, 0.3, 1)",
        progress: "progress 1.1s ease-in-out infinite",
        rise: "rise 640ms cubic-bezier(0.16, 1, 0.3, 1) both",
        drift: "drift 18s ease-in-out infinite",
        shake: "shake 280ms ease-in-out",
        "page-in": "page-in 420ms cubic-bezier(0.16, 1, 0.3, 1) both",
      },
    },
  },
  plugins: [],
};

export default config;
