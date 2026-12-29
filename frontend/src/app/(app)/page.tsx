"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronRight, Clock, Search } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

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
  person: "/people",
  organization: "/organizations",
  opportunity: "/pipeline",
  property: "/properties",
  closing: "/closings",
  loan: "/loans",
  loan_request: "/loans/requests",
};

function relatedHref(t: Task): string | null {
  const base = RELATED_BASE[t.related_type ?? ""];
  return base && t.related_id ? `${base}/${t.related_id}` : null;
}

function startOfDay(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

/** Plain-language due label plus whether it needs attention. */
function dueInfo(iso: string | null): { text: string; late: boolean; today: boolean } {
  if (!iso) return { text: "No date", late: false, today: false };
  const days = Math.round((startOfDay(new Date(iso)).getTime() - startOfDay(new Date()).getTime()) / DAY);
  if (days < 0) return { text: `Overdue · ${formatDate(iso, "MMM d")}`, late: true, today: false };
  if (days === 0) return { text: "Today", late: false, today: true };
  if (days === 1) return { text: "Tomorrow", late: false, today: false };
  return { text: formatDate(iso, "MMM d"), late: false, today: false };
}

const TYPE_LABEL: Record<string, string> = {
  follow_up: "Follow-up",
  call: "Call",
  research: "Review",
  review: "Review",
  approval: "Decision",
  due_diligence: "Diligence",
  general: "Task",
};

function Count({ n }: { n: number }) {
  return <span className="ml-2 rounded-md bg-muted px-1.5 py-0.5 align-middle text-xs font-medium text-ink-2">{n}</span>;
}

/** The one thing to do next, set against the numbers around it. */
function PriorityCard({ task, scope }: { task: Task; scope: "mine" | "team" }) {
  const action = useTaskAction();
  const href = relatedHref(task);
  const due = dueInfo(task.due_at);
  const kind = task.task_type === "approval" ? "Priority decision" : "Priority follow-up";
  return (
    <section className="relative grid gap-8 overflow-hidden rounded-2xl bg-navy bg-[radial-gradient(700px_320px_at_100%_0%,rgb(37_99_235/0.35),transparent_70%),radial-gradient(500px_260px_at_0%_100%,rgb(96_165_250/0.12),transparent_70%)] p-6 text-white shadow-lift ring-1 ring-white/5 motion-safe:animate-page-in sm:p-8 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-0">
      <div className="min-w-0 lg:pr-8">
        <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-300">
          <span className="size-1.5 rounded-full bg-brass" /> {kind}
        </p>
        <h2 className="mt-4 text-[30px] font-semibold leading-[1.1] tracking-tight sm:text-[38px]">{task.title}</h2>
        <p className="mt-2 text-sm text-slate-300">
          {[task.related_label, scope === "team" ? `Assigned to ${task.assignee_name ?? "no one"}` : null].filter(Boolean).join(" · ") || "General"}
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-4">
          {href && (
            <Link href={href} className="rounded-lg bg-gradient-to-b from-[rgb(59_130_246)] to-accent-ink px-5 py-2.5 text-sm font-semibold text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.2),0_8px_20px_-8px_rgb(37_99_235/0.8)] transition-[filter] hover:brightness-110">
              Open {task.related_type === "opportunity" ? "deal" : "record"}
            </Link>
          )}
          <button
            onClick={() => action.mutate({ id: task.id, action: "complete" })}
            className="rounded-lg border border-white/20 bg-white/[0.04] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-white/10"
          >
            Mark done
          </button>
          <span className="flex items-center gap-1.5 text-sm text-slate-300">
            <Clock className="size-4" />
            {[TYPE_LABEL[task.task_type] ?? "Task", due.today ? "Due today" : due.text].join(" · ")}
          </span>
        </div>
      </div>
      <div className="border-t border-white/15 pt-6 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-300">Next deadline</p>
        <p className="mt-3 text-[34px] font-semibold leading-none tracking-tight sm:text-[40px]">{due.today ? "Today" : (task.due_at ? formatDate(task.due_at, "MMM d, yyyy") : "No date")}</p>
        <dl className="mt-5 space-y-2 border-t border-white/15 pt-4 text-sm">
          <div className="flex justify-between gap-4">
            <dt className="text-slate-300">Priority</dt>
            <dd className="font-medium capitalize">{task.priority}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-slate-300">Owner</dt>
            <dd className="font-medium">{task.assignee_name ?? "Unassigned"}</dd>
          </div>
        </dl>
      </div>
    </section>
  );
}

function AttentionRow({ t, scope }: { t: Task; scope: "mine" | "team" }) {
  const due = dueInfo(t.due_at);
  const href = relatedHref(t);
  const Row = href ? Link : "div";
  return (
    <li>
      <Row href={href ?? "#"} className="group flex items-center gap-4 py-3.5">
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-subtle text-xs font-semibold text-ink-2">
          {(TYPE_LABEL[t.task_type] ?? "Task").slice(0, 2).toUpperCase()}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold text-ink">{t.title}</span>
          <span className="block truncate text-sm text-ink-3">
            {[t.related_label, TYPE_LABEL[t.task_type], scope === "team" ? t.assignee_name : null].filter(Boolean).join(" · ")}
          </span>
        </span>
        <span className={cn("shrink-0 text-sm tabular", due.late ? "font-semibold text-negative" : due.today ? "font-semibold text-accent" : "text-ink-2")}>{due.text}</span>
        <ChevronRight className="size-4 shrink-0 text-ink-3 group-hover:text-ink" />
      </Row>
    </li>
  );
}

function UpcomingDates({ query }: { query: string }) {
  const { can } = useAuth();
  const allowed = can("contracts");
  const { data, isLoading } = useQuery({
    queryKey: ["home", "dates"],
    queryFn: () => api.get<Page<CriticalDate>>("/critical-dates", { page_size: 8 }),
    enabled: allowed,
  });
  if (!allowed) return null;
  const items = (data?.items ?? []).filter((d) => !query || `${d.label} ${d.property_label ?? ""} ${d.related_label ?? ""}`.toLowerCase().includes(query));
  return (
    <section>
      <h2 className="text-[26px] font-semibold tracking-tight text-ink">
        Upcoming dates
        <Count n={items.length} />
      </h2>
      {isLoading ? (
        <Skeleton className="mt-4 h-48" />
      ) : items.length === 0 ? (
        <p className="mt-4 border-y border-line py-6 text-sm text-ink-3">No key dates on the calendar.</p>
      ) : (
        <ul className="mt-3 divide-y divide-line border-y border-line">
          {items.map((d) => (
            <li key={d.id}>
              <div className="group flex items-center gap-4 py-3">
                <span className="grid w-11 shrink-0 place-items-center rounded-lg border border-line bg-surface py-1 leading-none">
                  <span className="text-[10px] font-semibold uppercase tracking-wide text-ink-3">{formatDate(d.due_on, "MMM")}</span>
                  <span className="mt-0.5 text-lg font-semibold text-ink">{formatDate(d.due_on, "dd")}</span>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold text-ink">{d.label}</span>
                  <span className="block truncate text-sm text-ink-3">{d.property_label ?? d.related_label}</span>
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function HomePage() {
  const { can } = useAuth();
  const [scope, setScope] = useState<"mine" | "team">("mine");
  const [query, setQuery] = useState("");

  const { data, isLoading } = useQuery({
    queryKey: ["home", "tasks", scope],
    placeholderData: keepPreviousData,
    queryFn: () =>
      api.get<Page<Task>>("/tasks", {
        status: ["open", "in_progress"],
        ...(scope === "mine" ? { assignee: "me" } : {}),
        sort: "due_at",
        page_size: 30,
      }),
    refetchInterval: 60_000,
    enabled: can("tasks"),
  });

  const q = query.trim().toLowerCase();
  const tasks = useMemo(
    () => (data?.items ?? []).filter((t) => !q || `${t.title} ${t.related_label ?? ""} ${t.assignee_name ?? ""}`.toLowerCase().includes(q)),
    [data, q],
  );
  const [first, ...rest] = tasks;

  if (!can("dashboard")) return <EmptyState title="No access to Home" description="Ask an administrator for dashboard permission." />;

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="flex items-center gap-2.5 text-xs font-semibold uppercase tracking-[0.12em] text-ink-2">
            <span className="h-0.5 w-6 bg-accent" />
            {formatDate(new Date(), "EEEE · MMMM d, yyyy")}
          </p>
          <h1 className="mt-3 text-[56px] font-semibold leading-none tracking-[-0.03em] text-ink sm:text-[68px]">Home</h1>
        </div>
        <div className="flex items-center gap-3">
          <label className="flex h-10 w-48 items-center gap-2 rounded-lg border border-line-strong bg-surface px-3 text-sm text-ink-3 transition-[border-color,box-shadow] focus-within:border-accent/50 focus-within:ring-[3px] focus-within:ring-accent/[0.08] sm:w-60">
            <Search className="size-4 shrink-0" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search Home"
              aria-label="Search Home"
              className="w-full bg-transparent text-ink outline-none placeholder:text-ink-3"
            />
          </label>
          <div role="group" aria-label="View scope" className="flex rounded-lg border border-line bg-subtle p-0.5">
            {(["mine", "team"] as const).map((s) => (
              <button
                key={s}
                aria-pressed={scope === s}
                onClick={() => setScope(s)}
                className={cn("rounded-md px-3.5 py-1.5 text-sm font-medium transition-colors", scope === s ? "bg-surface text-ink shadow-sm" : "text-ink-2 hover:text-ink")}
              >
                {s === "mine" ? "My work" : "Team"}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-8">
        {isLoading ? (
          <Skeleton className="h-56 rounded-2xl" />
        ) : first ? (
          <PriorityCard task={first} scope={scope} />
        ) : (
          <div className="rounded-2xl border border-line bg-surface px-8 py-12 text-center">
            <p className="text-xl font-semibold text-ink">{q ? "Nothing matches that search" : scope === "mine" ? "Nothing is waiting on you" : "No open steps on the team"}</p>
            <p className="mt-1 text-sm text-ink-3">New steps show up here as deals move.</p>
          </div>
        )}
      </div>

      <div className="mt-10 grid gap-10 lg:grid-cols-2 lg:gap-14">
        <section>
          <h2 className="text-[26px] font-semibold tracking-tight text-ink">
            Also needs attention
            <Count n={rest.length} />
          </h2>
          {rest.length === 0 ? (
            <p className="mt-4 border-y border-line py-6 text-sm text-ink-3">Nothing else needs attention.</p>
          ) : (
            <ul className="mt-3 divide-y divide-line border-y border-line">
              {rest.map((t) => (
                <AttentionRow key={t.id} t={t} scope={scope} />
              ))}
            </ul>
          )}
        </section>
        <UpcomingDates query={q} />
      </div>
    </div>
  );
}
