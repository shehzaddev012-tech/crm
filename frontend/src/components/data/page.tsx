"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Lottie } from "@/components/ui/lottie";
import { cn, formatNumber } from "@/lib/utils";

export function PageHeader({
  title,
  description,
  actions,
  breadcrumbs,
  meta,
  kicker,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  breadcrumbs?: { label: string; href?: string }[];
  meta?: ReactNode;
  /** Small section label above the title, like "Relationships". */
  kicker?: string;
}) {
  return (
    <div className="mb-8 motion-safe:animate-page-in">
      {breadcrumbs && breadcrumbs.length > 0 && (
        <nav className="mb-2 flex flex-wrap items-center gap-1 text-xs text-ink-3">
          {breadcrumbs.map((b, i) => (
            <span key={i} className="flex items-center gap-1">
              {i > 0 && <ChevronRight className="size-3" />}
              {b.href ? (
                <Link href={b.href} className="hover:text-ink">
                  {b.label}
                </Link>
              ) : (
                <span className="text-ink-2">{b.label}</span>
              )}
            </span>
          ))}
        </nav>
      )}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between sm:gap-4">
        <div className="min-w-0">
          {kicker && (
            <p className="mb-3 flex items-center gap-2.5 text-xs font-semibold uppercase tracking-[0.12em] text-ink-2">
              <span className="h-0.5 w-6 rounded-full bg-gradient-to-r from-accent to-brass" /> {kicker}
            </p>
          )}
          <h1 className="break-words text-[34px] font-semibold sm:truncate leading-[1.05] tracking-[-0.025em] text-ink sm:text-[46px]">{title}</h1>
          {description && <p className="mt-1 text-sm text-ink-2">{description}</p>}
          {meta && <div className="mt-2 flex flex-wrap items-center gap-2">{meta}</div>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2 sm:shrink-0 sm:justify-end">{actions}</div>}
      </div>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center px-6 py-14 text-center", className)}>
      <Lottie
        src="/animations/empty-state.json"
        still={90}
        className="mb-2 h-[120px] w-[160px]"
        fallback={
          icon ? (
            <div className="flex size-full items-center justify-center">
              <div className="flex size-12 items-center justify-center rounded-xl border border-line bg-subtle text-ink-3 [&_svg]:size-5">{icon}</div>
            </div>
          ) : null
        }
      />
      <p className="text-sm font-semibold text-ink">{title}</p>
      {description && <p className="mt-1 max-w-sm text-sm text-ink-3">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/** Card container for a list: toolbar on top, table, footer. */
export function ListCard({ toolbar, children, footer }: { toolbar?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="space-y-3">
      {toolbar}
      <div className="overflow-hidden rounded-xl border border-line bg-surface shadow-card motion-safe:animate-page-in [animation-delay:60ms]">
        {children}
        {footer}
      </div>
    </div>
  );
}

export function BulkBar({ count, onClear, children }: { count: number; onClear: () => void; children: ReactNode }) {
  if (count === 0) return null;
  return (
    <div className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 z-40 flex max-w-[calc(100vw-1.5rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-1 rounded-xl border border-white/10 bg-navy px-2 py-1.5 text-sm text-white shadow-pop animate-slide-up">
      <span className="px-2 font-medium tabular">{formatNumber(count)} selected</span>
      <span className="mx-1 h-4 w-px bg-white/20" />
      {children}
      <span className="mx-1 h-4 w-px bg-white/20" />
      <Button variant="ghost" size="sm" onClick={onClear} className="text-white/70 hover:bg-white/10 hover:text-white">
        Clear
      </Button>
    </div>
  );
}

export const BulkButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { icon?: ReactNode }>(
  ({ children, icon, className, ...props }, ref) => (
    <Button ref={ref} variant="ghost" size="sm" className={cn("text-white hover:bg-white/10 hover:text-white", className)} {...props}>
      {icon}
      {children}
    </Button>
  ),
);
BulkButton.displayName = "BulkButton";

/** Label/value grid used on record detail pages. */
export function FieldGrid({ children, cols = 2 }: { children: ReactNode; cols?: 1 | 2 | 3 }) {
  return (
    <dl className={cn("grid gap-x-6 gap-y-4", cols === 1 && "grid-cols-1", cols === 2 && "grid-cols-1 sm:grid-cols-2", cols === 3 && "grid-cols-2 lg:grid-cols-3")}>
      {children}
    </dl>
  );
}

export function FieldItem({ label, children, extra, className }: { label: string; children: ReactNode; extra?: ReactNode; className?: string }) {
  const empty = children === null || children === undefined || children === "" || children === "—";
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="flex items-center gap-1.5 text-xs text-ink-3">
        {label}
        {extra}
      </dt>
      <dd className={cn("mt-0.5 truncate text-sm", empty ? "text-ink-3" : "text-ink")}>{empty ? "—" : children}</dd>
    </div>
  );
}

export function StatCard({ label, value, hint, href, tone }: { label: string; value: ReactNode; hint?: ReactNode; href?: string; tone?: "default" | "negative" | "caution" | "positive" }) {
  const body = (
    <>
      <p className="text-xs font-medium text-ink-3">{label}</p>
      <p
        className={cn(
          "mt-1.5 text-2xl font-semibold tracking-tight tabular",
          tone === "negative" && "text-negative",
          tone === "caution" && "text-caution",
          tone === "positive" && "text-positive",
        )}
      >
        {value}
      </p>
      {hint && <p className="mt-1 text-xs text-ink-3">{hint}</p>}
    </>
  );
  const cls = "block rounded-xl border border-line bg-surface p-4 shadow-card";
  return href ? (
    <Link href={href} className={cn(cls, "transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:border-accent/30 hover:shadow-lift")}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}
