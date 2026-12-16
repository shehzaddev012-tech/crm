"use client";

import { Landmark, Plus } from "lucide-react";
import { useState } from "react";

import { DataTable, type Column } from "@/components/data/data-table";
import { EmptyState } from "@/components/data/page";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useAuth } from "@/lib/auth";
import { formatCurrency, formatNumber } from "@/lib/utils";

import { useLoansByProperty, type LoanListItem } from "./api";
import { LoanFormSheet } from "./loan-forms";
import { RefinanceDate } from "./refinance-date";

const columns: Column<LoanListItem>[] = [
  { id: "loan", header: "Loan", cell: (l) => <p className="min-w-[160px] max-w-[280px] truncate font-medium text-ink">{l.label}</p> },
  { id: "lender", header: "Lender", cell: (l) => <span className="text-ink-2">{l.lender_name ?? "—"}</span> },
  { id: "amount", header: "Amount", align: "right", cell: (l) => formatCurrency(l.current_balance) },
  { id: "status", header: "Status", cell: (l) => <StatusBadge status={l.status} /> },
  { id: "maturity", header: "Refinance date", cell: (l) => <RefinanceDate loan={l} /> },
];

/** Loans for one property, shown on the deal's Financing tab. */
export function PropertyDebtTab({ propertyId }: { propertyId: string }) {
  const { can } = useAuth();
  const [creating, setCreating] = useState(false);
  const { data, isLoading } = useLoansByProperty(propertyId);
  const active = (data ?? []).filter((l) => l.status === "active");
  const total = active.reduce((s, l) => s + (l.current_balance ?? 0), 0);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-ink-2">
          {data && data.length > 0
            ? `${formatNumber(active.length)} active ${active.length === 1 ? "loan" : "loans"} · ${formatCurrency(total)} outstanding`
            : "Loans secured by this property."}
        </p>
        {can("debt", "create") && (
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus /> New loan request
          </Button>
        )}
      </div>
      <Card className="overflow-hidden">
        <DataTable
          columns={columns}
          data={data}
          loading={isLoading}
          dense
          rowHref={(l) => `/loans/${l.id}`}
          rowClassName={(l) => (l.status !== "active" ? "bg-subtle/40" : undefined)}
          empty={
            <EmptyState
              icon={<Landmark />}
              title="No loans"
              description="Add a loan request to track the lender, follow-ups and refinance date."
              action={
                can("debt", "create") ? (
                  <Button variant="primary" onClick={() => setCreating(true)}>
                    <Plus /> New loan request
                  </Button>
                ) : undefined
              }
            />
          }
        />
      </Card>
      <LoanFormSheet open={creating} onOpenChange={setCreating} propertyId={propertyId} />
    </div>
  );
}
