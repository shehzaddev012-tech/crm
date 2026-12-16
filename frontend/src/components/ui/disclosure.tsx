"use client";

import { ChevronRight } from "lucide-react";
import { useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * Keeps a form short: the fields people rarely need sit behind one quiet line.
 * Content stays mounted while closed, so values already in the form are still saved.
 */
export function Disclosure({
  label = "More details",
  hint,
  defaultOpen = false,
  children,
  className,
}: {
  label?: string;
  hint?: string;
  defaultOpen?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={cn("border-t border-line pt-3", className)}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="group flex w-full items-center gap-1.5 text-left text-sm font-medium text-ink-2 hover:text-ink"
      >
        <ChevronRight className={cn("size-4 text-ink-3 transition-transform", open && "rotate-90")} />
        {label}
        {hint && <span className="font-normal text-ink-3">· {hint}</span>}
      </button>
      <div className={cn("mt-4 space-y-6", !open && "hidden")}>{children}</div>
    </div>
  );
}
