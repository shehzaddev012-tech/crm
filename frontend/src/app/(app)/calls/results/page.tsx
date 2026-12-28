"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Suspense } from "react";

import { Card, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/misc";
import { PageSkeleton } from "@/components/layout/page-skeleton";
import { useUrlState } from "@/hooks/use-url-state";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";

type Row = Record<string, any>;
interface Results { track: string; totals: Row; items: Row[] }

const iso = (d: Date) => d.toISOString().slice(0, 10);
const TRACKS = [["listing", "Listing"], ["buyer_type", "Buyer type"], ["caller", "Caller"], ["touch", "Touch"]] as const;
const COLS: [string, string][] = [
  ["attempts", "Attempts"], ["connects", "Connects"], ["connect_rate", "Connect %"], ["people", "People"],
  ["qualified", "Qualified"], ["om_requests", "OM requests"], ["oms_sent", "OMs sent"], ["offer_requests", "Offer requests"],
  ["passes", "Passes"], ["opt_outs", "Opt-outs"],
];

function Cell({ k, v }: { k: string; v: unknown }) {
  if (v === null || v === undefined) return <span className="text-ink-3">—</span>;
  const n = Number(v);
  const text = k === "connect_rate" ? `${n}%` : String(n);
  return <span className={cn("tabular", n === 0 ? "text-ink-3" : k === "opt_outs" ? "font-semibold text-negative" : "text-ink")}>{text}</span>;
}

function ResultsView() {
  const { can } = useAuth();
  const url = useUrlState();
  const track = url.get("track") ?? "listing";
  const to = url.get("to") ?? iso(new Date());
  const from = url.get("from") ?? iso(new Date(Date.now() - 29 * 86400000));
  const { data, isLoading } = useQuery({
    queryKey: ["calls", "results", track, from, to],
    placeholderData: keepPreviousData,
    queryFn: () => api.get<Results>("/calls/results", { track, date_from: from, date_to: to }),
    enabled: can("outreach", "approve"),
  });
  if (!can("outreach", "approve")) return <p className="text-ink-3">The results review is for managers.</p>;
  const t = data?.totals;

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[34px] font-semibold leading-tight tracking-tight text-ink">30-day results</h1>
          <p className="mt-1 text-[15px] text-ink-2">Connects per attempt, qualified buyers, OM requests and opt-outs by track.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Input type="date" className="w-36" value={from} onChange={(e) => url.set({ from: e.target.value })} />
          <span className="text-ink-3">to</span>
          <Input type="date" className="w-36" value={to} onChange={(e) => url.set({ to: e.target.value })} />
        </div>
      </div>

      {t && (
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
          {[["Attempts", t.attempts], ["Connect %", t.connect_rate === null ? "—" : `${t.connect_rate}%`], ["Qualified", t.qualified], ["OM requests", t.om_requests], ["OMs sent", t.oms_sent], ["Opt-outs", t.opt_outs], ["Channel stops", t.channel_stops]].map(([l, v]) => (
            <div key={l} className="rounded-lg border border-line bg-surface p-3">
              <div className="text-xs text-ink-3">{l}</div>
              <div className="mt-1 text-xl font-semibold tabular text-ink">{v}</div>
            </div>
          ))}
        </div>
      )}

      <div className="mt-6 flex gap-1">
        {TRACKS.map(([k, l]) => (
          <button key={k} onClick={() => url.set({ track: k })} className={cn("rounded-md px-3 py-1.5 text-sm", track === k ? "bg-ink text-surface" : "text-ink-2 hover:bg-subtle")}>
            {l}
          </button>
        ))}
      </div>

      <Card className="mt-3">
        <CardHeader title={`By ${TRACKS.find(([k]) => k === track)?.[1].toLowerCase()}`} />
        {isLoading ? (
          <div className="p-4"><Skeleton className="h-24" /></div>
        ) : !data?.items.length ? (
          <p className="p-4 text-sm text-ink-3">No calls in this range.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs text-ink-3">
                  <th className="px-4 py-2 font-medium">{TRACKS.find(([k]) => k === track)?.[1]}</th>
                  {COLS.map(([k, l]) => <th key={k} className="px-3 py-2 text-right font-medium">{l}</th>)}
                </tr>
              </thead>
              <tbody>
                {data.items.map((r, i) => (
                  <tr key={i} className="border-b border-line last:border-0">
                    <td className="px-4 py-2 text-ink">{String(r.track).replace(/_/g, " ")}</td>
                    {COLS.map(([k]) => <td key={k} className="px-3 py-2 text-right"><Cell k={k} v={r[k]} /></td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

export default function ResultsPage() {
  return <Suspense fallback={<PageSkeleton />}><ResultsView /></Suspense>;
}
