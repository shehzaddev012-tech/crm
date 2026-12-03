"use client";

import { Landmark, Plus } from "lucide-react";
import Link from "next/link";
import { Suspense, useMemo, useState } from "react";

import { DataTable, useColumnVisibility, type Column } from "@/components/data/data-table";
import { ColumnsMenu, FacetFilter, FilterChips, MoreFilters, SearchInput, Toolbar, type FilterChip, type MoreFilterField } from "@/components/data/filters";
import { EmptyState, ListCard, PageHeader } from "@/components/data/page";
import { SavedViewsMenu } from "@/components/data/saved-views";
import { TableFooter } from "@/components/data/table-footer";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useListQuery } from "@/hooks/use-list-query";
import { useAuth } from "@/lib/auth";
import { cn, formatCurrency, formatDate, formatNumber, formatPercent, formatRelative, titleCase } from "@/lib/utils";

import { COVENANT_STATE_LABELS, COVENANT_STATES, LOAN_STATUSES, LOAN_TYPES, RATE_TYPES, useLoanFacets, type LoanListItem } from "@/features/debt/api";
import { CovenantStateBadge, LoanFormSheet } from "@/features/debt/loan-forms";

const MORE: MoreFilterField[] = [{ type: "date-range", label: "Maturity date", minKey: "maturity_from", maxKey: "maturity_to" }];
const CHIP_LABELS: Record<string, string> = { maturity_from: "Matures after", maturity_to: "Matures before" };
const BUCKETS = ["year", "quarter", "month"] as const;
type BucketKind = (typeof BUCKETS)[number];
const STATE_RANK: Record<string, number> = { breach: 5, projected_breach: 4, watch: 3, insufficient_data: 2, pass: 1, none: 0 };

function MaturityCell({ l }: { l: LoanListItem }) {
  if (!l.maturity_on) return <span className="text-ink-3">—</span>;
  const m = l.months_to_maturity;
  const tone = m !== null && m <= 6 ? "font-medium text-negative" : l.in_refi_window ? "font-medium text-caution" : "text-ink-3";
  return (
    <div className="whitespace-nowrap">
      <p className="text-ink">{formatDate(l.maturity_on)}</p>
      <p className={cn("text-xs", tone)}>
        {m === null ? "" : m < 0 ? "Matured" : `${formatNumber(m)} mo`}
        {l.in_refi_window && m !== null && m >= 0 ? " · refi window" : ""}
      </p>
    </div>
  );
}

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
  { id: "lender", header: "Lender", sortKey: "lender_name", hideable: true, cell: (l) => <span className="text-ink-2">{l.lender_name ?? "—"}</span> },
  { id: "type", header: "Type", sortKey: "loan_type", hideable: true, cell: (l) => <span className="text-ink-2">{titleCase(l.loan_type)}</span> },
  { id: "balance", header: "Balance", sortKey: "current_balance", align: "right", hideable: true, cell: (l) => formatCurrency(l.current_balance, { compact: true }) },
  {
    id: "rate",
    header: "Rate",
    sortKey: "rate",
    align: "right",
    hideable: true,
    cell: (l) => (
      <div className="whitespace-nowrap">
        <p>{formatPercent(l.rate, 2)}</p>
        {l.rate_type === "floating" && <p className="text-xs text-ink-3">floating</p>}
      </div>
    ),
  },
  { id: "maturity", header: "Maturity", sortKey: "maturity_on", hideable: true, cell: (l) => <MaturityCell l={l} /> },
  { id: "covenants", header: "Covenants", sortKey: "covenant_state", hideable: true, cell: (l) => <CovenantStateBadge state={l.covenant_state} /> },
  { id: "status", header: "Status", sortKey: "status", hideable: true, cell: (l) => <StatusBadge status={l.status} /> },
  {
    id: "cap",
    header: "Cap expiry",
    hideable: true,
    cell: (l) => {
      if (!l.cap_expires_on) return <span className="text-ink-3">—</span>;
      const days = (new Date(l.cap_expires_on).getTime() - Date.now()) / 86_400_000;
      return <span className={cn("whitespace-nowrap", days < 0 ? "text-ink-3" : days <= 90 ? "font-medium text-caution" : "text-ink-2")}>{formatDate(l.cap_expires_on)}</span>;
    },
  },
  { id: "updated", header: "Updated", sortKey: "updated_at", hideable: true, defaultHidden: true, cell: (l) => <span className="whitespace-nowrap text-xs text-ink-3">{formatRelative(l.updated_at)}</span> },
];

function LoansView() {
  const { can } = useAuth();
  const list = useListQuery<LoanListItem>("loans", "/loans");
  const { url } = list;
  const [creating, setCreating] = useState(false);
  const cols = useColumnVisibility("loans", columns);
  const filterParams = useMemo(() => {
    const { page: _p, page_size: _s, sort: _o, ladder: _l, ...rest } = url.params;
    return rest;
  }, [url.params]);
  const { data: facets } = useLoanFacets(filterParams);

  const chips: FilterChip[] = Object.entries(CHIP_LABELS)
    .filter(([k]) => url.get(k))
    .map(([k, label]) => ({ key: k, label, value: formatDate(url.get(k)), onRemove: () => url.set({ [k]: null }) }));
  for (const [key, label] of [["status", "Status"], ["rate_type", "Rate"], ["loan_type", "Type"], ["covenant_state", "Covenants"], ["lender_name", "Lender"]] as const) {
    const values = url.getAll(key);
    if (values.length)
      chips.unshift({
        key,
        label,
        value: values.map((v) => (key === "covenant_state" ? COVENANT_STATE_LABELS[v] ?? v : key === "lender_name" ? v : titleCase(v))).join(", "),
        onRemove: () => url.set({ [key]: null }),
      });
  }

  const facetOptions = (counts: Record<string, number> | undefined, values: readonly string[], label: (v: string) => string) =>
    values.map((v) => ({ value: v, label: label(v), count: counts?.[v] ?? 0 }));


  const active = !!(chips.length || url.get("q"));

  return (
    <>
      <PageHeader
        title="Financing"
        description="Lenders, loan requests and follow-ups for each deal."
        actions={
          <>
            {can("debt", "create") && (
              <Button variant="primary" onClick={() => setCreating(true)}>
                <Plus /> New loan
              </Button>
            )}
          </>
        }
      />

      <ListCard
        toolbar={
          <div className="space-y-2.5">
            <Toolbar
              right={
                <>
                  <SavedViewsMenu module="debt" />
                  <ColumnsMenu columns={columns} hidden={cols.hidden} onToggle={cols.toggle} onReset={cols.reset} />
                </>
              }
            >
              <SearchInput value={url.get("q") ?? ""} onChange={(q) => url.set({ q })} placeholder="Search loan, number, lender…" />
              <FacetFilter label="Status" options={facetOptions(facets?.status, LOAN_STATUSES, titleCase)} selected={url.getAll("status")} onChange={(v) => url.set({ status: v })} />
              <FacetFilter label="Rate" options={facetOptions(facets?.rate_type, RATE_TYPES, titleCase)} selected={url.getAll("rate_type")} onChange={(v) => url.set({ rate_type: v })} />
              <FacetFilter label="Type" options={facetOptions(facets?.loan_type, LOAN_TYPES, titleCase)} selected={url.getAll("loan_type")} onChange={(v) => url.set({ loan_type: v })} />
              <FacetFilter
                label="Covenants"
                options={facetOptions(facets?.covenant_state, COVENANT_STATES, (v) => COVENANT_STATE_LABELS[v] ?? titleCase(v))}
                selected={url.getAll("covenant_state")}
                onChange={(v) => url.set({ covenant_state: v })}
              />
              <FacetFilter
                label="Lender"
                searchable
                options={Object.entries(facets?.lender_name ?? {}).sort().map(([v, c]) => ({ value: v, label: v, count: c }))}
                selected={url.getAll("lender_name")}
                onChange={(v) => url.set({ lender_name: v })}
              />
              <MoreFilters fields={MORE} values={url.params} onApply={(v) => url.set(v)} />
            </Toolbar>
            <FilterChips chips={chips} onClear={() => url.replaceAll({ q: url.get("q"), sort: url.get("sort"), ladder: url.get("ladder") })} />
          </div>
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
          hidden={cols.hidden}
          empty={
            <EmptyState
              icon={<Landmark />}
              title={active ? "No loans match these filters" : "No loans yet"}
              description={active ? "Try removing a filter or broadening your search." : "Add a loan to track its terms, maturity, covenants and reporting."}
              action={
                can("debt", "create") && !active ? (
                  <Button variant="primary" onClick={() => setCreating(true)}>
                    <Plus /> New loan
                  </Button>
                ) : undefined
              }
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
    <Suspense>
      <LoansView />
    </Suspense>
  );
}
