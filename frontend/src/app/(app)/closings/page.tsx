"use client";

import { useQuery } from "@tanstack/react-query";
import { KeyRound, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Suspense, useMemo, useState } from "react";

import { EmptyState } from "@/components/data/page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { useUrlState } from "@/hooks/use-url-state";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn, formatCurrency, formatDate, isOverdue } from "@/lib/utils";

import type { ClosingListItem } from "@/features/closing/api";
import { ClosingCreateSheet } from "@/features/closing/closing-form";

function ClosingsView() {
  const { can } = useAuth();
  const router = useRouter();
  const url = useUrlState();
  const [creating, setCreating] = useState(false);
  const showing = url.get("show") === "open" ? "open" : "closed";
  const year = url.get("year") ?? "";
  const q = url.get("q") ?? "";

  const { data, isLoading } = useQuery({
    queryKey: ["closings", "closed-list", showing, q],
    queryFn: () =>
      api.get<{ items: ClosingListItem[]; total: number }>("/closings", {
        page_size: 200,
        status: showing === "closed" ? "completed" : "open",
        sort: showing === "closed" ? "-closed_on" : "scheduled_closing_on",
        ...(q ? { q } : {}),
      }),
  });

  const all = data?.items ?? [];
  const years = useMemo(() => Array.from(new Set(all.map((c) => (c.closed_on ?? c.scheduled_closing_on ?? "").slice(0, 4)).filter(Boolean))).sort().reverse(), [all]);
  const items = year ? all.filter((c) => (c.closed_on ?? c.scheduled_closing_on ?? "").startsWith(year)) : all;

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="flex items-center gap-2.5 text-xs font-semibold uppercase tracking-[0.12em] text-ink-2">
            <span className="h-0.5 w-6 bg-accent" /> Acquisitions
          </p>
          <h1 className="mt-3 text-[48px] font-semibold leading-none tracking-[-0.03em] text-ink sm:text-[64px]">Closed properties</h1>
          <p className="mt-4 max-w-xl text-[15px] text-ink-2">Open a property to see the closing details, documents and email threads together.</p>
        </div>
        <div className="flex items-center gap-3">
          <label className="flex h-10 w-44 items-center rounded-lg border border-line-strong bg-surface px-3 text-sm sm:w-56">
            <input
              value={q}
              onChange={(e) => url.set({ q: e.target.value || null })}
              placeholder="Search closed properties"
              aria-label="Search closed properties"
              className="w-full bg-transparent text-ink outline-none placeholder:text-ink-3"
            />
          </label>
          {can("closing", "create") && showing === "open" && (
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus /> Open closing
            </Button>
          )}
        </div>
      </div>

      <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
        <div className="flex items-center gap-4">
          <p className="text-lg font-semibold text-ink">{isLoading ? "Loading" : `${items.length} propert${items.length === 1 ? "y" : "ies"}`}</p>
          <div role="group" aria-label="Which closings" className="flex rounded-lg border border-line bg-subtle p-0.5 text-sm">
            {(
              [
                ["closed", "Closed"],
                ["open", "In closing"],
              ] as const
            ).map(([v, label]) => (
              <button
                key={v}
                aria-pressed={showing === v}
                onClick={() => url.set({ show: v === "closed" ? null : v, year: null })}
                className={cn("rounded-md px-3 py-1 font-medium", showing === v ? "bg-surface text-ink shadow-sm" : "text-ink-2 hover:text-ink")}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {years.length > 0 && (
          <label className="flex items-center gap-2 text-sm text-ink-2">
            Closing year
            <select value={year} onChange={(e) => url.set({ year: e.target.value || null })} className="h-9 rounded-md border border-line-strong bg-surface px-2.5 text-ink">
              <option value="">All years</option>
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {isLoading ? (
        <Skeleton className="mt-4 h-48" />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<KeyRound />}
          title={showing === "closed" ? "No closed properties yet" : "Nothing is in closing"}
          description={showing === "closed" ? "A property appears here once its closing is completed." : "A closing opens when a deal reaches the closing stage."}
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left">
            <thead>
              <tr className="border-b border-line text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                <th className="py-3 pr-4 font-semibold">Property</th>
                <th className="px-4 py-3 font-semibold">{showing === "closed" ? "Closing date" : "Scheduled"}</th>
                <th className="px-4 py-3 font-semibold">{showing === "closed" ? "Final purchase price" : "Purchase price"}</th>
                <th className="py-3 pl-4 font-semibold">Coordinator</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {items.map((c) => {
                const date = c.closed_on ?? c.scheduled_closing_on;
                return (
                  <tr key={c.id} className="group hover:bg-subtle/60">
                    <td className="py-4 pr-4">
                      <Link href={`/closings/${c.id}`} className="block text-[16px] font-semibold text-ink group-hover:text-accent">
                        {c.opportunity_title ?? "Closing"} <span aria-hidden className="text-accent">→</span>
                      </Link>
                      <span className="text-sm text-ink-3">{c.property_label}</span>
                    </td>
                    <td className={cn("px-4 py-4 text-sm tabular", showing === "open" && isOverdue(c.scheduled_closing_on) ? "font-medium text-negative" : "text-ink")}>
                      {date ? formatDate(date) : <span className="text-ink-3">Not set</span>}
                    </td>
                    <td className="px-4 py-4 text-sm tabular text-ink">{c.purchase_price != null ? formatCurrency(c.purchase_price) : <span className="text-ink-3">Not recorded</span>}</td>
                    <td className="py-4 pl-4 text-sm text-ink">{c.coordinator_name ?? <span className="text-ink-3">Unassigned</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <ClosingCreateSheet open={creating} onOpenChange={setCreating} onCreated={(c) => router.push(`/closings/${c.id}`)} />
    </>
  );
}

export default function ClosingsPage() {
  return (
    <Suspense>
      <ClosingsView />
    </Suspense>
  );
}
