"use client";

import { useQuery } from "@tanstack/react-query";
import { GitBranch, KanbanSquare, Plus, Table2, Upload } from "lucide-react";
import Link from "next/link";
import { Suspense, useMemo, useState } from "react";

import { DataTable, useColumnVisibility, type Column } from "@/components/data/data-table";
import { ColumnsMenu, FacetFilter, FilterChips, MoreFilters, SearchInput, Toolbar, type FilterChip, type MoreFilterField } from "@/components/data/filters";
import { EmptyState, ListCard, PageHeader } from "@/components/data/page";
import { SavedViewsMenu } from "@/components/data/saved-views";
import { TableFooter } from "@/components/data/table-footer";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Avatar } from "@/components/ui/misc";
import { useListQuery } from "@/hooks/use-list-query";
import { useUrlState } from "@/hooks/use-url-state";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn, formatCurrency, formatDate, formatNumber, formatRelative, isOverdue, titleCase } from "@/lib/utils";

import {
  DEAD_REASON_LABELS,
  DEAD_REASONS,
  PRIORITIES,
  STAGES,
  stageLabel,
  useUserOptions,
  type OpportunityFacets,
  type OpportunityListItem,
} from "@/features/pipeline/api";
import { PipelineBoard } from "@/features/pipeline/board";
import { MetricsStrip } from "@/features/pipeline/metrics-strip";
import { AddDealSheet } from "@/features/pipeline/add-deal";

const MORE: MoreFilterField[] = [
  { type: "range", label: "Deal value", minKey: "min_value", maxKey: "max_value", suffix: "$" },
  { type: "select", label: "Stalled", key: "stalled", options: [{ value: "true", label: "Only stalled" }] },
  { type: "select", label: "Next action", key: "overdue", options: [{ value: "true", label: "Overdue only" }] },
];
const CHIP_LABELS: Record<string, string> = { min_value: "Min value", max_value: "Max value", stalled: "Stalled", overdue: "Overdue" };
const BOARD_KEYS = ["q", "owner_id", "priority", "source", "min_value", "max_value", "stalled", "overdue"];

const columns: Column<OpportunityListItem>[] = [
  {
    id: "title",
    header: "Opportunity",
    sortKey: "title",
    cell: (o) => (
      <div className="min-w-[220px] max-w-[340px]">
        <p className="truncate font-medium text-ink">{o.title}</p>
        <p className="truncate text-xs text-ink-3">{[o.property_label !== o.title ? o.property_label : null, o.property_city, o.property_state].filter(Boolean).join(", ") || "—"}</p>
      </div>
    ),
  },
  {
    id: "stage",
    header: "Stage",
    sortKey: "stage",
    cell: (o) => (
      <div className="flex items-center gap-1.5">
        <StatusBadge status={o.stage} label={stageLabel(o.stage)} />
        {o.stage === "dead" && o.dead_reason && <span className="text-xs text-ink-3">{DEAD_REASON_LABELS[o.dead_reason]}</span>}
      </div>
    ),
  },
  {
    id: "age",
    header: "In stage",
    sortKey: "stage_entered_at",
    align: "right",
    hideable: true,
    cell: (o) => <span className={cn(o.stalled && "font-medium text-caution")}>{formatNumber(Math.floor(o.stage_age_days))}d</span>,
  },
  { id: "value", header: "Value", sortKey: "value", align: "right", hideable: true, cell: (o) => formatCurrency(o.value, { compact: true }) },
  {
    id: "next",
    header: "Next action",
    sortKey: "next_action_at",
    hideable: true,
    cell: (o) =>
      o.next_action_at || o.next_action ? (
        <div className="max-w-[240px]">
          <p className="truncate text-ink-2">{o.next_action ?? "—"}</p>
          {o.next_action_at && <p className={cn("text-xs", isOverdue(o.next_action_at) ? "font-medium text-negative" : "text-ink-3")}>{formatDate(o.next_action_at)}</p>}
        </div>
      ) : o.stage === "nurture" && o.next_touch_on ? (
        <span className="text-xs text-ink-3">Touch {formatDate(o.next_touch_on)}</span>
      ) : (
        <span className="text-ink-3">—</span>
      ),
  },
  { id: "priority", header: "Priority", sortKey: "priority", hideable: true, cell: (o) => <StatusBadge status={o.priority} /> },
  {
    id: "owner",
    header: "Owner",
    hideable: true,
    cell: (o) =>
      o.owner_name ? (
        <span className="flex items-center gap-1.5 whitespace-nowrap text-ink-2">
          <Avatar name={o.owner_name} size={20} />
          {o.owner_name}
        </span>
      ) : (
        <span className="text-ink-3">Unassigned</span>
      ),
  },
  { id: "source", header: "Source", hideable: true, defaultHidden: true, cell: (o) => <span className="text-ink-2">{o.source ?? "—"}</span> },
  { id: "updated", header: "Updated", sortKey: "updated_at", hideable: true, cell: (o) => <span className="whitespace-nowrap text-xs text-ink-3">{formatRelative(o.updated_at)}</span> },
];

function TableView() {
  const list = useListQuery<OpportunityListItem>("opportunities", "/opportunities");
  const { url } = list;
  const cols = useColumnVisibility("pipeline", columns);
  const { data: users } = useUserOptions();
  const userName = (id: string) => users?.find((u) => u.id === id)?.full_name ?? "Unknown user";

  const filterParams = useMemo(() => {
    const { page: _p, page_size: _s, sort: _o, view: _v, ...rest } = url.params;
    return rest;
  }, [url.params]);

  const { data: facets } = useQuery({
    queryKey: ["opportunities", "facets", filterParams],
    queryFn: () => api.get<OpportunityFacets>("/opportunities/facets", filterParams),
    placeholderData: (prev) => prev,
  });

  const chips: FilterChip[] = Object.entries(CHIP_LABELS)
    .filter(([k]) => url.get(k))
    .map(([k, label]) => ({ key: k, label, value: k === "stalled" || k === "overdue" ? "Yes" : url.get(k)!, onRemove: () => url.set({ [k]: null }) }));
  const multi: [string, string, (v: string) => string][] = [
    ["stage", "Stage", stageLabel],
    ["priority", "Priority", titleCase],
    ["owner_id", "Owner", userName],
    ["source", "Source", (v) => v],
    ["dead_reason", "Dead reason", (v) => DEAD_REASON_LABELS[v] ?? v],
  ];
  for (const [key, label, fmt] of multi) {
    const values = url.getAll(key);
    if (values.length) chips.unshift({ key, label, value: values.map(fmt).join(", "), onRemove: () => url.set({ [key]: null }) });
  }
  const filtered = chips.length > 0 || !!url.get("q");

  return (
    <ListCard
      toolbar={
        <div className="space-y-2.5">
          <Toolbar
            right={
              <>
                <SavedViewsMenu module="pipeline" />
                <ColumnsMenu columns={columns} hidden={cols.hidden} onToggle={cols.toggle} onReset={cols.reset} />
              </>
            }
          >
            <SearchInput value={url.get("q") ?? ""} onChange={(q) => url.set({ q })} placeholder="Search opportunity, property, city…" />
            <FacetFilter label="Stage" options={STAGES.map((s) => ({ value: s, label: stageLabel(s), count: facets?.stage[s] ?? 0 }))} selected={url.getAll("stage")} onChange={(v) => url.set({ stage: v })} />
            <FacetFilter label="Priority" options={PRIORITIES.map((p) => ({ value: p, label: titleCase(p), count: facets?.priority[p] ?? 0 }))} selected={url.getAll("priority")} onChange={(v) => url.set({ priority: v })} />
            <FacetFilter
              label="Owner"
              searchable
              options={Object.entries(facets?.owner_id ?? {}).map(([v, c]) => ({ value: v, label: userName(v), count: c }))}
              selected={url.getAll("owner_id")}
              onChange={(v) => url.set({ owner_id: v })}
            />
            <FacetFilter label="Source" options={Object.entries(facets?.source ?? {}).sort().map(([v, c]) => ({ value: v, label: v, count: c }))} selected={url.getAll("source")} onChange={(v) => url.set({ source: v })} />
            <FacetFilter
              label="Dead reason"
              options={DEAD_REASONS.map((r) => ({ value: r, label: DEAD_REASON_LABELS[r], count: facets?.dead_reason[r] ?? 0 }))}
              selected={url.getAll("dead_reason")}
              onChange={(v) => url.set({ dead_reason: v })}
            />
            <MoreFilters fields={MORE} values={url.params} onApply={(v) => url.set(v)} />
          </Toolbar>
          <FilterChips chips={chips} onClear={() => url.replaceAll({ view: "table", q: url.get("q"), sort: url.get("sort") })} />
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
        rowHref={(o) => `/pipeline/${o.id}`}
        hidden={cols.hidden}
        rowClassName={(o) => (o.stage === "dead" ? "text-ink-2" : undefined)}
        empty={
          <EmptyState
            icon={<GitBranch />}
            title={filtered ? "No opportunities match these filters" : "No opportunities yet"}
            description={filtered ? "Try removing a filter or broadening your search." : "Create an opportunity from a property to start a pursuit."}
          />
        }
      />
    </ListCard>
  );
}

function BoardView() {
  const url = useUrlState();
  const { data: users } = useUserOptions();
  const params = useMemo(() => Object.fromEntries(BOARD_KEYS.filter((k) => url.getAll(k).length).map((k) => [k, url.getAll(k).length > 1 ? url.getAll(k) : url.get(k)])), [url]);
  const owners = url.getAll("owner_id");

  return (
    <div className="space-y-3">
      <Toolbar right={<SavedViewsMenu module="pipeline" />}>
        <SearchInput value={url.get("q") ?? ""} onChange={(q) => url.set({ q })} placeholder="Search opportunity, property, city…" />
        <FacetFilter
          label="Owner"
          searchable
          options={(users ?? []).map((u) => ({ value: u.id, label: u.full_name }))}
          selected={owners}
          onChange={(v) => url.set({ owner_id: v })}
        />
        <FacetFilter label="Priority" options={PRIORITIES.map((p) => ({ value: p, label: titleCase(p) }))} selected={url.getAll("priority")} onChange={(v) => url.set({ priority: v })} />
        <MoreFilters fields={MORE} values={url.params} onApply={(v) => url.set(v)} />
        {(url.get("stalled") || url.get("overdue") || url.get("min_value") || url.get("max_value")) && (
          <Badge tone="blue">Filtered</Badge>
        )}
      </Toolbar>
      <PipelineBoard params={params} />
    </div>
  );
}

/** Deals as a plain list: what it is, where it stands, what is next, when, and who leads it. */
function DealsList({ scope }: { scope: "mine" | "team" }) {
  const { user } = useAuth();
  const url = useUrlState();
  const stage = url.get("stage") ?? "";
  const order = url.get("sort") ?? "next_action_at";
  const q = url.get("q") ?? "";
  const { data, isLoading } = useQuery({
    queryKey: ["opportunities", "deals-list", scope, stage, order, q, user?.id],
    queryFn: () =>
      api.get<{ items: OpportunityListItem[]; total: number }>("/opportunities", {
        page_size: 100,
        sort: order,
        stage: stage ? stage : ACTIVE_STAGE_LIST,
        ...(scope === "mine" && user ? { owner_id: user.id } : {}),
        ...(q ? { q } : {}),
      }),
  });
  const items = data?.items ?? [];

  return (
    <>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
        <p className="text-lg font-semibold text-ink">{isLoading ? "Loading" : `${items.length} deal${items.length === 1 ? "" : "s"}`}</p>
        <div className="flex flex-wrap items-center gap-4 text-sm text-ink-2">
          <label className="flex items-center gap-2">
            Stage
            <select
              value={stage}
              onChange={(e) => url.set({ stage: e.target.value || null })}
              className="h-9 rounded-md border border-line-strong bg-surface px-2.5 text-ink"
            >
              <option value="">All stages</option>
              {STAGES.map((s) => (
                <option key={s} value={s}>
                  {stageLabel(s)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2">
            Sort
            <select
              value={order}
              onChange={(e) => url.set({ sort: e.target.value === "next_action_at" ? null : e.target.value })}
              className="h-9 rounded-md border border-line-strong bg-surface px-2.5 text-ink"
            >
              <option value="next_action_at">Next task due</option>
              <option value="-updated_at">Recently updated</option>
              <option value="title">Property name</option>
            </select>
          </label>
        </div>
      </div>

      {items.length === 0 && !isLoading ? (
        <EmptyState
          icon={<GitBranch />}
          title={q || stage ? "No deals match" : scope === "mine" ? "No deals assigned to you" : "No deals yet"}
          description="Add a deal with just a property name to get started."
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left">
            <thead>
              <tr className="border-b border-line text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                <th className="py-3 pr-4 font-semibold">Property</th>
                <th className="px-4 py-3 font-semibold">Stage</th>
                <th className="px-4 py-3 font-semibold">Next action</th>
                <th className="px-4 py-3 font-semibold">Task due</th>
                <th className="py-3 pl-4 font-semibold">Deal lead</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {items.map((o) => (
                <tr key={o.id} className="group hover:bg-subtle/60">
                  <td className="py-4 pr-4">
                    <Link href={`/pipeline/${o.id}`} className="block text-[16px] font-semibold text-ink group-hover:text-accent">
                      {o.title}
                    </Link>
                    <span className="text-sm text-ink-3">{[o.property_label, o.property_city, o.property_state].filter(Boolean).join(", ")}</span>
                  </td>
                  <td className="px-4 py-4">
                    <span className="rounded-md bg-subtle px-2.5 py-1 text-xs font-medium text-ink-2">{stageLabel(o.stage)}</span>
                  </td>
                  <td className="px-4 py-4 text-sm text-ink">
                    {o.next_action ?? <span className="text-ink-3">None set</span>}
                    {o.stalled && <span className="block text-xs text-caution">Stalled · {formatNumber(Math.floor(o.stage_age_days))} days in stage</span>}
                  </td>
                  <td className="px-4 py-4 text-sm tabular">
                    {o.next_action_at ? (
                      <span className={cn("font-semibold", isOverdue(o.next_action_at) ? "text-negative" : "text-ink")}>{formatDate(o.next_action_at, "MMM d")}</span>
                    ) : (
                      <span className="text-ink-3">—</span>
                    )}
                  </td>
                  <td className="py-4 pl-4 text-sm text-ink">{o.owner_name ?? <span className="text-ink-3">Unassigned</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

const ACTIVE_STAGE_LIST = ["sourced", "screening", "research", "underwriting", "contact", "negotiation", "offer", "under_contract", "due_diligence", "closing"];

function PipelineView() {
  const { can } = useAuth();
  const url = useUrlState();
  const view = url.get("view") === "board" ? "board" : "list";
  const [scope, setScope] = useState<"mine" | "team">("mine");
  const [creating, setCreating] = useState(false);

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="flex items-center gap-2.5 text-xs font-semibold uppercase tracking-[0.12em] text-ink-2">
            <span className="h-0.5 w-6 bg-accent" /> Acquisitions
          </p>
          <h1 className="mt-3 text-[56px] font-semibold leading-none tracking-[-0.03em] text-ink sm:text-[68px]">Deals</h1>
        </div>
        <div className="flex items-center gap-3">
          <label className="flex h-10 w-44 items-center gap-2 rounded-lg border border-line-strong bg-surface px-3 text-sm sm:w-56">
            <input
              value={url.get("q") ?? ""}
              onChange={(e) => url.set({ q: e.target.value || null })}
              placeholder="Search deals"
              aria-label="Search deals"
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
          {can("pipeline", "approve") && (
            <Link href="/pipeline/import">
              <Button>
                <Upload />
                Import sheet
              </Button>
            </Link>
          )}
          {can("pipeline", "create") && (
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus />
              Add deal
            </Button>
          )}
        </div>
      </div>

      <div className="mt-8 flex items-center justify-between border-b border-line">
        <nav className="-mb-px flex gap-6" aria-label="Deals views">
          <span className="border-b-2 border-accent pb-2.5 text-[15px] font-medium text-accent">Active deals</span>
          {can("debt") && (
            <Link href="/loans" className="border-b-2 border-transparent pb-2.5 text-[15px] font-medium text-ink-2 hover:text-ink">
              Financing
            </Link>
          )}
        </nav>
        <div className="mb-2.5 flex gap-1 text-sm">
          {(
            [
              ["list", "List"],
              ["board", "Board"],
            ] as const
          ).map(([v, label]) => (
            <button
              key={v}
              onClick={() => url.set({ view: v === "list" ? null : v })}
              className={cn("rounded px-2.5 py-1 font-medium", view === v ? "bg-muted text-ink" : "text-ink-3 hover:text-ink")}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {view === "board" ? (
        <div className="mt-6">
          <BoardView />
        </div>
      ) : (
        <DealsList scope={scope} />
      )}
      <AddDealSheet open={creating} onOpenChange={setCreating} />
    </>
  );
}

export default function PipelinePage() {
  return (
    <Suspense>
      <PipelineView />
    </Suspense>
  );
}
