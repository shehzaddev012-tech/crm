"use client";

import { Landmark, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Suspense, useState } from "react";

import { EmptyState, PageHeader } from "@/components/data/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { PageSkeleton } from "@/components/layout/page-skeleton";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/lib/auth";
import { cn, formatCurrency, formatDate } from "@/lib/utils";

import { FinancingTabs } from "@/features/debt/financing-tabs";
import { LoanRequestSheet, PURPOSE_LABELS, REQUEST_STATUS_LABELS, useLoanRequests } from "@/features/debt/requests";

function RequestsView() {
  const { can } = useAuth();
  const router = useRouter();
  const url = useUrlState();
  const status = url.get("status") ?? "open";
  const [creating, setCreating] = useState(false);
  const { data, isLoading } = useLoanRequests({ page_size: 200, ...(status === "all" ? {} : { status }) });
  const items = data?.items ?? [];

  return (
    <>
      <PageHeader
        title="Financing"
        description="Loan requests sent to lenders, with each lender's follow-up and quote."
        actions={
          can("debt", "create") ? (
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus /> New loan request
            </Button>
          ) : undefined
        }
      />
      <FinancingTabs />

      <div className="mt-4 flex gap-1 text-sm" role="group" aria-label="Which requests">
        {(["open", "won", "closed", "all"] as const).map((s) => (
          <button
            key={s}
            aria-pressed={status === s}
            onClick={() => url.set({ status: s === "open" ? null : s })}
            className={cn("rounded-md px-3 py-1 font-medium", status === s ? "bg-subtle text-ink" : "text-ink-2 hover:text-ink")}
          >
            {s === "all" ? "All" : REQUEST_STATUS_LABELS[s]}
          </button>
        ))}
      </div>

      {isLoading ? (
        <Skeleton className="mt-4 h-40" />
      ) : items.length === 0 ? (
        <EmptyState icon={<Landmark />} title="No loan requests here" description="Create one, then add each lender you send it to." />
      ) : (
        <div className="mt-3 overflow-x-auto rounded-lg border border-line bg-surface">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="border-b border-line text-xs text-ink-3">
              <tr>
                <th className="px-4 py-2.5 font-medium">Request</th>
                <th className="px-4 py-2.5 font-medium">Purpose</th>
                <th className="px-4 py-2.5 text-right font-medium">Amount</th>
                <th className="px-4 py-2.5 font-medium">Lenders</th>
                <th className="px-4 py-2.5 font-medium">Next follow-up</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {items.map((r) => (
                <tr key={r.id} className="cursor-pointer hover:bg-subtle/60" onClick={() => router.push(`/loans/requests/${r.id}`)}>
                  <td className="px-4 py-3">
                    <Link href={`/loans/requests/${r.id}`} className="font-medium text-ink hover:text-accent" onClick={(e) => e.stopPropagation()}>
                      {r.title}
                    </Link>
                    <p className="text-xs text-ink-3">{r.property_label ?? "No property linked"}</p>
                  </td>
                  <td className="px-4 py-3 text-ink-2">{PURPOSE_LABELS[r.purpose] ?? r.purpose}</td>
                  <td className="px-4 py-3 text-right tabular">{r.amount != null ? formatCurrency(r.amount) : "—"}</td>
                  <td className="px-4 py-3 text-ink-2">
                    {r.lender_count} sent · {r.quote_count} quoted
                  </td>
                  <td className={cn("px-4 py-3", r.overdue_follow_ups ? "font-medium text-negative" : "text-ink-2")}>
                    {r.next_follow_up_on ? formatDate(r.next_follow_up_on) : "—"}
                    {r.overdue_follow_ups > 0 && ` · ${r.overdue_follow_ups} overdue`}
                  </td>
                  <td className="px-4 py-3">
                    <Badge tone={r.status === "won" ? "green" : r.status === "open" ? "blue" : "neutral"}>{REQUEST_STATUS_LABELS[r.status] ?? r.status}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <LoanRequestSheet open={creating} onOpenChange={setCreating} onSaved={(r) => router.push(`/loans/requests/${r.id}`)} />
    </>
  );
}

export default function LoanRequestsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <RequestsView />
    </Suspense>
  );
}
