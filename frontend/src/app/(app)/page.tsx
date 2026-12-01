"use client";

import { useQuery } from "@tanstack/react-query";
import { Check } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { EmptyState } from "@/components/data/page";
import { Skeleton } from "@/components/ui/misc";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn, formatDate } from "@/lib/utils";

import type { CriticalDate } from "@/features/contracts/api";
import { useTaskAction, type Task } from "@/features/tasks/api";

interface Page<T> {
  items: T[];
  total: number;
}

const DAY = 86_400_000;

const RELATED_BASE: Record<string, string> = {
  property: "/properties",
  person: "/people",
  organization: "/organizations",
  opportunity: "/pipeline",
};

function relatedHref(t: Task): string | null {
  const base = RELATED_BASE[t.related_type ?? ""];
  return base && t.related_id ? `${base}/${t.related_id}` : null;
}

/** Plain-language due label plus whether it needs attention. */
function dueInfo(iso: string | null): { text: string; late: boolean; soon: boolean } {
  if (!iso) return { text: "No date", late: false, soon: false };
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const due = new Date(iso);
  due.setHours(0, 0, 0, 0);
  const days = Math.round((due.getTime() - start.getTime()) / DAY);
  if (days < 0) return { text: `${-days}d overdue`, late: true, soon: false };
  if (days === 0) return { text: "Today", late: false, soon: true };
  if (days === 1) return { text: "Tomorrow", late: false, soon: true };
  return { text: formatDate(iso, "MMM d"), late: false, soon: days <= 7 };
}

function NextSteps({ scope }: { scope: "mine" | "team" }) {
  const action = useTaskAction();
  const { data, isLoading } = useQuery({
    queryKey: ["home", "tasks", scope],
    queryFn: () =>
      api.get<Page<Task>>("/tasks", {
        status: ["open", "in_progress"],
        ...(scope === "mine" ? { assignee: "me" } : {}),
        sort: "due_at",
        page_size: 25,
      }),
    refetchInterval: 60_000,
  });
  const items = data?.items ?? [];

  if (isLoading) {
    return (
      <div className="space-y-2">
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} className="h-12" />
        ))}
      </div>
    );
  }
  if (items.length === 0) {
    return <EmptyState title={scope === "mine" ? "Nothing is waiting on you" : "No open steps on the team"} description="New steps show up here as deals move." />;
  }

  const [first, ...rest] = items;
  const firstDue = dueInfo(first.due_at);
  const firstHref = relatedHref(first);
  return (
    <div className="space-y-6">
      <section className="border-l-[3px] border-accent bg-surface px-5 py-4 shadow-[0_0_0_1px_rgb(var(--line))]">
        <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-accent">
          <span className="size-2 rounded-full bg-accent" /> Priority
        </p>
        <h3 className="mt-1.5 text-xl font-semibold leading-snug text-ink">{first.title}</h3>
        <p className="mt-1 text-sm text-ink-2">
          {[first.related_label, scope === "team" ? first.assignee_name : null].filter(Boolean).join(" · ") || "General"}
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {firstHref && (
            <Link href={firstHref} className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-ink">
              Open
            </Link>
          )}
          <button
            onClick={() => action.mutate({ id: first.id, action: "complete" })}
            className="rounded-md border border-line-strong px-4 py-2 text-sm font-medium text-ink hover:bg-subtle"
          >
            Mark done
          </button>
          <span className={cn("text-sm", firstDue.late ? "font-semibold text-negative" : "text-ink-2")}>{firstDue.text}</span>
        </div>
      </section>

      {rest.length > 0 && (
        <section>
          <h3 className="mb-2 text-sm font-semibold text-ink">Also needs attention</h3>
          <ul className="divide-y divide-line border-y border-line">
            {rest.map((t) => {
              const due = dueInfo(t.due_at);
              const href = relatedHref(t);
              return (
                <li key={t.id} className="flex items-center gap-3 py-3">
                  <button
                    onClick={() => action.mutate({ id: t.id, action: "complete" })}
                    aria-label={`Mark "${t.title}" done`}
                    className="flex size-5 shrink-0 items-center justify-center rounded-sm border border-line-strong text-transparent transition-colors hover:border-accent hover:bg-accent hover:text-white"
                  >
                    <Check className="size-3.5" strokeWidth={3} />
                  </button>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] text-ink">{t.title}</p>
                    <p className="mt-0.5 truncate text-xs text-ink-3">
                      {href ? (
                        <Link href={href} className="hover:text-accent hover:underline">
                          {t.related_label ?? "Open record"}
                        </Link>
                      ) : (
                        (t.related_label ?? "General")
                      )}
                      {scope === "team" && t.assignee_name ? <> · {t.assignee_name}</> : null}
                    </p>
                  </div>
                  <span className={cn("shrink-0 text-xs tabular", due.late ? "font-semibold text-negative" : due.soon ? "font-medium text-caution" : "text-ink-3")}>{due.text}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

function KeyDates() {
  const { can } = useAuth();
  const allowed = can("contracts");
  const { data, isLoading } = useQuery({
    queryKey: ["home", "dates"],
    queryFn: () => api.get<Page<CriticalDate>>("/critical-dates", { page_size: 7 }),
    enabled: allowed,
  });
  if (!allowed) return null;
  const items = data?.items ?? [];
  return (
    <section>
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="text-lg font-semibold text-ink">Upcoming dates</h2>
        <Link href="/critical-dates" className="text-xs text-accent hover:underline">
          All key dates
        </Link>
      </div>
      {isLoading ? (
        <Skeleton className="h-40" />
      ) : items.length === 0 ? (
        <p className="border-y border-line py-6 text-sm text-ink-3">No key dates on the calendar.</p>
      ) : (
        <ul className="divide-y divide-line border-y border-line">
          {items.map((d) => {
            const due = dueInfo(d.due_on);
            return (
              <li key={d.id} className="flex items-start gap-3 py-2.5">
                <div className="w-11 shrink-0 text-center leading-none">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-3">{formatDate(d.due_on, "MMM")}</p>
                  <p className="mt-0.5 text-xl font-semibold text-ink">{formatDate(d.due_on, "d")}</p>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-ink">{d.label}</p>
                  <p className="truncate text-xs text-ink-3">{d.property_label ?? d.related_label}</p>
                </div>
                {due.late && <span className="text-xs font-semibold text-negative">{due.text}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

export default function HomePage() {
  const { user, can } = useAuth();
  const [scope, setScope] = useState<"mine" | "team">("mine");

  if (!can("dashboard")) return <EmptyState title="No access to Home" description="Ask an administrator for dashboard permission." />;

  return (
    <div>
      <header className="mb-8 border-b border-line-strong pb-5">
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-3">{formatDate(new Date(), "EEEE, MMMM d")}</p>
        <h1 className="mt-1 text-[32px] font-semibold leading-tight tracking-tight text-ink">
          {greeting()}, {user?.full_name.split(" ")[0]}.
        </h1>
      </header>

      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section>
          <div className="mb-3 flex items-end justify-between gap-3">
            <h2 className="text-lg font-semibold text-ink">Needs attention</h2>
            <div className="flex gap-5 text-sm" role="tablist">
              {(["mine", "team"] as const).map((s) => (
                <button
                  key={s}
                  role="tab"
                  aria-selected={scope === s}
                  onClick={() => setScope(s)}
                  className={cn("border-b-2 pb-1 transition-colors", scope === s ? "border-accent font-medium text-ink" : "border-transparent text-ink-3 hover:text-ink")}
                >
                  {s === "mine" ? "My work" : "Team"}
                </button>
              ))}
            </div>
          </div>
          <NextSteps scope={scope} />
        </section>
        <KeyDates />
      </div>
    </div>
  );
}
