"use client";

import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, FileSignature } from "lucide-react";
import Link from "next/link";
import { Fragment, Suspense, useState } from "react";

import { EmptyState } from "@/components/data/page";
import { Badge } from "@/components/ui/badge";
import { Checkbox, Skeleton } from "@/components/ui/misc";
import { PageSkeleton } from "@/components/layout/page-skeleton";
import { useUrlState } from "@/hooks/use-url-state";
import { api, type Page } from "@/lib/api";
import { cn, formatCurrency, formatDate } from "@/lib/utils";

import { offerTone, ORIGIN_LABELS, STATUS_LABELS, STRUCTURE_LABELS, useOfferVersions, type OfferListItem } from "@/features/offers/api";

type Stage = { key: string; label: string; hint: string; match: (o: OfferListItem) => boolean };
const STAGES: Stage[] = [
  { key: "drafting", label: "Drafting", hint: "Being written or waiting for approval", match: (o) => ["draft", "pending_approval", "approved"].includes(o.status) },
  { key: "negotiating", label: "Out for response", hint: "Sent, or countered by the other side", match: (o) => ["sent", "countered"].includes(o.status) },
  { key: "contract", label: "Under contract", hint: "Accepted; diligence and closing ahead", match: (o) => o.status === "accepted" && (!o.closing_status || o.closing_status === "open") },
  { key: "closed", label: "Closed", hint: "Closing finished", match: (o) => o.status === "accepted" && !!o.closing_status && o.closing_status !== "open" },
  { key: "lost", label: "Lost", hint: "Rejected, expired or withdrawn", match: (o) => ["rejected", "expired", "withdrawn"].includes(o.status) },
];

const money = (n: number | null) => (n == null ? "—" : formatCurrency(n));
const daysLabel = (n: number | null) => (n == null ? null : `${n} days`);

function financing(o: OfferListItem) {
  const s = STRUCTURE_LABELS[o.structure] ?? o.structure;
  return o.financing_contingency ? `${s}, contingent${o.financing_days ? ` (${o.financing_days} days)` : ""}` : s;
}

function DateCell({ on, days, estimated }: { on: string | null; days: number | null; estimated?: boolean }) {
  if (on) return <span className={cn(on < new Date().toISOString().slice(0, 10) && "text-negative")}>{formatDate(on)}{estimated && <span className="text-ink-3"> (est.)</span>}</span>;
  return <span className="text-ink-3">{daysLabel(days) ?? "—"}</span>;
}

function Versions({ id }: { id: string }) {
  const { data = [], isLoading } = useOfferVersions(id);
  if (isLoading) return <p className="py-2 text-xs text-ink-3">Loading versions…</p>;
  return (
    <table className="w-full text-xs">
      <thead>
        <tr className="text-ink-3">
          <th className="py-1 pr-3 text-left font-medium">Version</th>
          <th className="px-3 py-1 text-left font-medium">From</th>
          <th className="px-3 py-1 text-right font-medium">Price</th>
          <th className="px-3 py-1 text-right font-medium">Deposit</th>
          <th className="px-3 py-1 text-left font-medium">Financing</th>
          <th className="px-3 py-1 text-left font-medium">Diligence</th>
          <th className="px-3 py-1 text-left font-medium">Closing</th>
          <th className="py-1 pl-3 text-left font-medium">Status</th>
        </tr>
      </thead>
      <tbody>
        {[...data].sort((a, b) => b.version - a.version).map((v) => (
          <tr key={v.id} className="border-t border-line/60">
            <td className="py-1.5 pr-3 font-medium text-ink">v{v.version}{v.is_latest && <span className="ml-1 text-ink-3">(current)</span>}</td>
            <td className="px-3 py-1.5 text-ink-2">{ORIGIN_LABELS[v.origin]}</td>
            <td className="px-3 py-1.5 text-right tabular">{money(v.price)}</td>
            <td className="px-3 py-1.5 text-right tabular">{money(v.earnest_money)}</td>
            <td className="px-3 py-1.5 text-ink-2">{financing(v)}</td>
            <td className="px-3 py-1.5 text-ink-2">{daysLabel(v.feasibility_days) ?? "—"}</td>
            <td className="px-3 py-1.5 text-ink-2">{daysLabel(v.closing_days) ?? "—"}</td>
            <td className="py-1.5 pl-3"><Badge tone={offerTone(v.status)}>{STATUS_LABELS[v.status]}</Badge></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function OffersView() {
  const url = useUrlState();
  const showLost = url.get("lost") === "1";
  const [open, setOpen] = useState<string | null>(null);
  const { data, isLoading } = useQuery({
    queryKey: ["offers", "pipeline"],
    queryFn: () => api.get<Page<OfferListItem>>("/offers", { page_size: 200, latest_only: true, sort: "-updated_at" }),
  });
  const items = data?.items ?? [];
  const stages = STAGES.filter((s) => showLost || s.key !== "lost");

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[34px] font-semibold leading-tight tracking-tight text-ink">Offers and closings</h1>
          <p className="mt-1 text-[15px] text-ink-2">Every live offer with its price, deposit, financing, diligence and closing date. Open a row to see older versions.</p>
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-sm text-ink-2">
          <Checkbox checked={showLost} onChange={(v) => url.set({ lost: v ? "1" : null })} label="Show lost offers" /> Show lost offers
        </label>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {STAGES.slice(0, 4).map((s) => {
          const rows = items.filter(s.match);
          return (
            <div key={s.key} className="rounded-lg border border-line bg-surface px-4 py-3">
              <p className="text-xs text-ink-3">{s.label}</p>
              <p className="text-2xl font-semibold tabular text-ink">{rows.length}</p>
              <p className="text-xs text-ink-3">{formatCurrency(rows.reduce((t, o) => t + o.price, 0), { compact: true })}</p>
            </div>
          );
        })}
      </div>

      {isLoading ? (
        <Skeleton className="mt-6 h-48" />
      ) : items.length === 0 ? (
        <EmptyState icon={<FileSignature />} title="No offers yet" description="Offers are made from a deal (Create LOI)." />
      ) : (
        <div className="mt-6 overflow-x-auto">
          <table className="w-full min-w-[1000px] text-left text-sm">
            <thead>
              <tr className="border-b border-line text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                <th className="py-3 pr-3">Deal</th>
                <th className="px-3 py-3 text-right">Price</th>
                <th className="px-3 py-3 text-right">Deposit</th>
                <th className="px-3 py-3">Financing</th>
                <th className="px-3 py-3">Diligence ends</th>
                <th className="px-3 py-3">Closing</th>
                <th className="py-3 pl-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {stages.map((s) => {
                const rows = items.filter(s.match);
                if (!rows.length) return null;
                return (
                  <Fragment key={s.key}>
                    <tr className="bg-subtle/60">
                      <td colSpan={7} className="px-2 py-2 text-xs font-semibold text-ink-2">
                        {s.label} <span className="font-normal text-ink-3">· {rows.length} · {s.hint}</span>
                      </td>
                    </tr>
                    {rows.map((o) => (
                      <Fragment key={o.id}>
                        <tr className="cursor-pointer border-b border-line align-top hover:bg-subtle/40" onClick={() => setOpen(open === o.id ? null : o.id)}>
                          <td className="py-3 pr-3">
                            <div className="flex items-start gap-1.5">
                              {open === o.id ? <ChevronDown className="mt-0.5 size-4 text-ink-3" /> : <ChevronRight className="mt-0.5 size-4 text-ink-3" />}
                              <div>
                                <Link href={`/pipeline/${o.opportunity_id}`} onClick={(e) => e.stopPropagation()} className="font-medium text-ink hover:text-accent">
                                  {o.opportunity_title ?? "Deal"}
                                </Link>
                                <p className="text-xs text-ink-3">
                                  {o.property_label}
                                  {o.version_count > 1 && ` · ${o.version_count} versions`}
                                  {o.owner_name && ` · ${o.owner_name}`}
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className="px-3 py-3 text-right font-medium tabular text-ink">{money(o.price)}</td>
                          <td className="px-3 py-3 text-right tabular">{money(o.earnest_money)}</td>
                          <td className="px-3 py-3 text-ink-2">{financing(o)}</td>
                          <td className="px-3 py-3"><DateCell on={o.diligence_ends_on} days={o.feasibility_days} /></td>
                          <td className="px-3 py-3">
                            <DateCell on={o.closing_on} days={o.closing_days} estimated={o.closing_on_estimated && !!o.closing_on} />
                            {o.closing_id && (
                              <Link href={`/closings/${o.closing_id}`} onClick={(e) => e.stopPropagation()} className="block text-xs text-accent hover:underline">
                                Open closing
                              </Link>
                            )}
                          </td>
                          <td className="py-3 pl-3">
                            <Badge tone={offerTone(o.status)}>{STATUS_LABELS[o.status]}</Badge>
                            {o.overdue && <p className="mt-1 text-xs text-negative">Response overdue</p>}
                            {!o.overdue && o.response_due_at && <p className="mt-1 text-xs text-ink-3">Reply by {formatDate(o.response_due_at)}</p>}
                          </td>
                        </tr>
                        {open === o.id && (
                          <tr className="border-b border-line bg-subtle/30">
                            <td colSpan={7} className="px-8 py-3">
                              <Versions id={o.id} />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    ))}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export default function OffersPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <OffersView />
    </Suspense>
  );
}
