"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { Suspense } from "react";

import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/misc";
import { PageSkeleton } from "@/components/layout/page-skeleton";
import { useUrlState } from "@/hooks/use-url-state";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";

import { LISTING_STATUS_LABELS, LISTING_TONES } from "@/features/properties/api";

type Row = Record<string, any>;
interface Dashboard {
  totals: { calls: number; connects: number; qualified: number; overdue: number; overdue_callbacks: number; offers: number; closings: number; connect_rate: number | null };
  by_caller: Row[];
  by_listing: Row[];
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const PRESETS = [["7 days", 7], ["30 days", 30], ["90 days", 90]] as const;

function Num({ v, bad }: { v: number; bad?: boolean }) {
  return <span className={cn("tabular", v === 0 ? "text-ink-3" : bad ? "font-semibold text-negative" : "text-ink")}>{v}</span>;
}

function TeamView() {
  const { can } = useAuth();
  const url = useUrlState();
  const to = url.get("to") ?? iso(new Date());
  const from = url.get("from") ?? iso(new Date(Date.now() - 6 * 86400000));
  const { data, isLoading } = useQuery({
    queryKey: ["calls", "dashboard", from, to],
    placeholderData: keepPreviousData,
    queryFn: () => api.get<Dashboard>("/calls/dashboard", { date_from: from, date_to: to }),
    enabled: can("outreach", "approve"),
  });
  if (!can("outreach", "approve")) return <p className="text-ink-3">The team dashboard is for managers.</p>;
  const t = data?.totals;

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[34px] font-semibold leading-tight tracking-tight text-ink">Team dashboard</h1>
          <p className="mt-1 text-[15px] text-ink-2">Calls, connects, qualified buyers, overdue calls, offers and closings, by caller and by listing.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {PRESETS.map(([label, days]) => (
            <button key={label} onClick={() => url.set({ from: iso(new Date(Date.now() - (days - 1) * 86400000)), to: null })} className="rounded-md border border-line px-2 py-1 text-ink-2 hover:bg-subtle">
              {label}
            </button>
          ))}
          <Input type="date" className="w-36" value={from} onChange={(e) => url.set({ from: e.target.value })} />
          <span className="text-ink-3">to</span>
          <Input type="date" className="w-36" value={to} onChange={(e) => url.set({ to: e.target.value })} />
        </div>
      </div>

      {isLoading || !t ? (
        <Skeleton className="mt-6 h-64" />
      ) : (
        <>
          <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
            {[
              ["Calls", t.calls], ["Connects", t.connects], ["Connect rate", t.connect_rate == null ? "—" : `${t.connect_rate}%`],
              ["Qualified buyers reached", t.qualified], ["Overdue calls", t.overdue], ["Offers made", t.offers], ["Closings opened", t.closings],
            ].map(([label, v]) => (
              <div key={label as string} className="rounded-lg border border-line bg-surface px-4 py-3">
                <p className="text-xs text-ink-3">{label}</p>
                <p className={cn("text-2xl font-semibold tabular", label === "Overdue calls" && Number(v) > 0 ? "text-negative" : "text-ink")}>{v}</p>
              </div>
            ))}
          </div>

          <Card className="mt-6">
            <CardHeader title="By caller" />
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-right text-sm">
                <thead>
                  <tr className="border-b border-line text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                    <th className="px-4 py-2 text-left">Caller</th><th className="px-3 py-2">Calls</th><th className="px-3 py-2">Connects</th><th className="px-3 py-2">Rate</th>
                    <th className="px-3 py-2">Qualified</th><th className="px-3 py-2">Open calls</th><th className="px-3 py-2">Overdue</th><th className="px-3 py-2">Overdue callbacks</th>
                    <th className="px-3 py-2">Do not call</th><th className="px-3 py-2">Offers</th><th className="px-4 py-2">Closings</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {data.by_caller.length === 0 ? (
                    <tr><td colSpan={11} className="px-4 py-6 text-center text-ink-3">No calls in this period.</td></tr>
                  ) : data.by_caller.map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-2.5 text-left font-medium text-ink">
                        <Link href={`/calls?scope=all&caller_id=${r.id}`} className="hover:text-accent">{r.full_name}</Link>
                      </td>
                      <td className="px-3 py-2.5"><Num v={r.calls} /></td>
                      <td className="px-3 py-2.5"><Num v={r.connects} /></td>
                      <td className="px-3 py-2.5 text-ink-2">{r.calls ? `${Math.round((r.connects / r.calls) * 100)}%` : "—"}</td>
                      <td className="px-3 py-2.5"><Num v={r.qualified} /></td>
                      <td className="px-3 py-2.5"><Num v={r.open_calls} /></td>
                      <td className="px-3 py-2.5"><Num v={r.overdue} bad /></td>
                      <td className="px-3 py-2.5"><Num v={r.overdue_callbacks} bad /></td>
                      <td className="px-3 py-2.5"><Num v={r.do_not_call} /></td>
                      <td className="px-3 py-2.5"><Num v={r.offers} /></td>
                      <td className="px-4 py-2.5"><Num v={r.closings} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card className="mt-6">
            <CardHeader title="By listing" description="Calls and connects are for the period; buyer counts are current." />
            <div className="overflow-x-auto">
              <table className="w-full min-w-[980px] text-right text-sm">
                <thead>
                  <tr className="border-b border-line text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                    <th className="px-4 py-2 text-left">Listing</th><th className="px-3 py-2">Calls</th><th className="px-3 py-2">Connects</th><th className="px-3 py-2">Buyers</th>
                    <th className="px-3 py-2">Brochures</th><th className="px-3 py-2">NDAs</th><th className="px-3 py-2">Interested</th><th className="px-3 py-2">Tours</th>
                    <th className="px-3 py-2">Passed</th><th className="px-3 py-2">Overdue</th><th className="px-3 py-2">Offers</th><th className="px-4 py-2 text-left">Closing</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {data.by_listing.length === 0 ? (
                    <tr><td colSpan={12} className="px-4 py-6 text-center text-ink-3">No listing activity yet.</td></tr>
                  ) : data.by_listing.map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-2.5 text-left">
                        <Link href={`/properties/${r.id}?tab=buyers`} className="font-medium text-ink hover:text-accent">{r.label}</Link>
                        <span className="ml-2"><Badge tone={LISTING_TONES[r.listing_status] ?? "neutral"}>{LISTING_STATUS_LABELS[r.listing_status] ?? r.listing_status}</Badge></span>
                        {r.city && <p className="text-xs text-ink-3">{r.city}</p>}
                      </td>
                      <td className="px-3 py-2.5"><Num v={r.calls} /></td>
                      <td className="px-3 py-2.5"><Num v={r.connects} /></td>
                      <td className="px-3 py-2.5"><Num v={r.buyers} /></td>
                      <td className="px-3 py-2.5"><Num v={r.brochures} /></td>
                      <td className="px-3 py-2.5"><Num v={r.ndas} /></td>
                      <td className="px-3 py-2.5"><Num v={r.interested} /></td>
                      <td className="px-3 py-2.5"><Num v={r.tours} /></td>
                      <td className="px-3 py-2.5"><Num v={r.passed} /></td>
                      <td className="px-3 py-2.5"><Num v={r.overdue} bad /></td>
                      <td className="px-3 py-2.5"><Num v={r.offers} /></td>
                      <td className="px-4 py-2.5 text-left text-ink-2">{r.closing_status ? r.closing_status : r.accepted ? "Accepted" : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </>
  );
}

export default function TeamDashboardPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <TeamView />
    </Suspense>
  );
}
