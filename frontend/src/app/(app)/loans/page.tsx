"use client";

import { Landmark, Plus } from "lucide-react";
import { Suspense, useMemo, useState } from "react";

import { DataTable, type Column } from "@/components/data/data-table";
import { FacetFilter, SearchInput, Toolbar } from "@/components/data/filters";
import { EmptyState, ListCard, PageHeader } from "@/components/data/page";
import { TableFooter } from "@/components/data/table-footer";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PageSkeleton } from "@/components/layout/page-skeleton";
import { useListQuery } from "@/hooks/use-list-query";
import { useAuth } from "@/lib/auth";
import { formatCurrency, titleCase } from "@/lib/utils";

import { LOAN_STATUSES, useLoanFacets, type LoanListItem } from "@/features/debt/api";
import { FinancingTabs } from "@/features/debt/financing-tabs";
import { LoanFormSheet } from "@/features/debt/loan-forms";
import { RefinanceDate } from "@/features/debt/refinance-date";

const columns: Column<LoanListItem>[] = [
  {
    id: "loan",
    header: "Loan",
    sortKey: "label",
    cell: (l) => (
      <div className="min-w-[200px] max-w-[320px]">
        <p className="truncate font-medium text-ink">{l.label}</p>
        <p className="truncate text-xs text-ink-3">{l.property_label ?? "No property linked"}</p>
      </div>
    ),
  },
  { id: "lender", header: "Lender", sortKey: "lender_name", cell: (l) => <span className="text-ink-2">{l.lender_name ?? "—"}</span> },
  { id: "amount", header: "Amount", sortKey: "current_balance", align: "right", cell: (l) => formatCurrency(l.current_balance) },
  { id: "status", header: "Status", sortKey: "status", cell: (l) => <StatusBadge status={l.status} /> },
  { id: "maturity", header: "Refinance date", sortKey: "maturity_on", cell: (l) => <RefinanceDate loan={l} /> },
];

function LoansView() {
  const { can } = useAuth();
  const list = useListQuery<LoanListItem>("loans", "/loans");
  const { url } = list;
  const [creating, setCreating] = useState(false);
  const filterParams = useMemo(() => {
    const { page: _p, page_size: _s, sort: _o, ...rest } = url.params;
    return rest;
  }, [url.params]);
  const { data: facets } = useLoanFacets(filterParams);
  const filtered = !!(url.getAll("status").length || url.get("q"));

  return (
    <>
      <PageHeader
        title="Financing"
        description="Loans by lender, with their status and refinance dates. Loan requests to several lenders are on the first tab."
        actions={
          can("debt", "create") ? (
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus /> New loan
            </Button>
          ) : undefined
        }
      />
      <div className="mb-4">
        <FinancingTabs />
      </div>

      <ListCard
        toolbar={
          <Toolbar>
            <SearchInput value={url.get("q") ?? ""} onChange={(q) => url.set({ q })} placeholder="Search loan or lender…" />
            <FacetFilter
              label="Status"
              options={LOAN_STATUSES.map((s) => ({ value: s, label: titleCase(s), count: facets?.status?.[s] ?? 0 }))}
              selected={url.getAll("status")}
              onChange={(v) => url.set({ status: v })}
            />
          </Toolbar>
        }
        footer={
          <TableFooter
            page={list.page}
            pageSize={list.pageSize}
            total={list.data?.total ?? 0}
            onPage={(page) => url.set({ page }, { resetPage: false })}
            onPageSize={(size) => url.set({ page_size: size })}
          />
        }
      >
        <DataTable
          columns={columns}
          data={list.data?.items}
          loading={list.isLoading}
          fetching={list.isFetching}
          sort={url.get("sort")}
          onSortChange={(sort) => url.set({ sort })}
          rowHref={(l) => `/loans/${l.id}`}
          empty={
            <EmptyState
              icon={<Landmark />}
              title={filtered ? "No loans match" : "No loans yet"}
              description={filtered ? "Try clearing the search or status filter." : "Add one to track the lender, follow-ups and refinance date."}
            />
          }
        />
      </ListCard>

      <LoanFormSheet open={creating} onOpenChange={setCreating} />
    </>
  );
}

export default function LoansPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <LoansView />
    </Suspense>
  );
}
