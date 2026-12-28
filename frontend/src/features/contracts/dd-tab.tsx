"use client";

import { RecordDocuments } from "@/features/documents/record-documents";
import { WorkbookLinkCard } from "@/features/google/workbook-link";
import { AlertTriangle, ClipboardList, ClipboardPaste, Flag, Lock, MoreHorizontal, Pencil, Plus, Rows3, ShieldAlert, Trash2 } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { UserPicker } from "@/components/data/entity-picker";
import { EmptyState } from "@/components/data/page";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { ConfirmDialog, Dialog, Sheet } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { Avatar, Checkbox, Progress, Skeleton, Tooltip } from "@/components/ui/misc";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn, formatCurrency, formatDate, titleCase, toNumber } from "@/lib/utils";

import {
  DD_CATEGORY_LABELS,
  DD_STATUS_TONES,
  DD_STATUSES,
  RISK_CATEGORIES,
  SEVERITIES,
  useApplyTemplate,
  useDDItems,
  useDeleteDDItem,
  useEscalateDDItem,
  useSaveDDItem,
  useSaveRisk,
  useTemplates,
  type Contract,
  type DDItem,
} from "./api";

const CATEGORY_ORDER = ["title", "survey", "environmental", "physical", "zoning", "tenancy", "financial", "legal", "general"];

/** Rows copied from a spreadsheet: Item, Status, Due, Notes (tab separated; a header row is skipped). */
function parseWorkbookRows(text: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const line of text.split(String.fromCharCode(10))) {
    const cells = line.split(String.fromCharCode(9)).map((c) => c.trim());
    const title = cells[0];
    if (!title || /^(item|checklist item|document|description)$/i.test(title)) continue;
    const raw = (cells[1] ?? "").toLowerCase();
    const status = /^(done|complete|completed|received|yes|y|ok)$/.test(raw)
      ? "complete"
      : /(progress|pending|ordered|requested|waiting)/.test(raw)
        ? "in_progress"
        : /(n\/a|waived|na)/.test(raw)
          ? "waived"
          : "not_started";
    const d = cells[2] ? new Date(cells[2]) : null;
    const due_on = d && !Number.isNaN(d.getTime()) ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` : null;
    out.push({ title, status, due_on, description: cells[3] || null, suite: cells[4] || null, source: "manual", category: "general" });
  }
  return out;
}

export function DDStatusBadge({ status }: { status: string }) {
  return (
    <Badge tone={DD_STATUS_TONES[status] ?? "neutral"} dot>
      {titleCase(status)}
    </Badge>
  );
}

function DDItemSheet({ open, onOpenChange, contractId, item, items }: { open: boolean; onOpenChange: (o: boolean) => void; contractId: string; item: DDItem | null; items: DDItem[] }) {
  const save = useSaveDDItem(contractId);
  const [v, setV] = useState<Record<string, unknown>>({});

  useEffect(() => {
    if (!open) return;
    setV(
      item
        ? {
            title: item.title, suite: item.suite ?? "", category: item.category, description: item.description ?? "", owner_id: item.owner_id, status: item.status,
            due_on: item.due_on ?? "", depends_on: item.depends_on, source: item.source, findings: item.findings ?? "",
            severity: item.severity ?? "", cost_impact: item.cost_impact ?? "", resolution: item.resolution ?? "",
          }
        : { title: "", category: "general", status: "not_started", depends_on: [], source: "manual", severity: "", cost_impact: "", due_on: "" },
    );
  }, [open, item]);

  const set = (k: string, value: unknown) => setV((s) => ({ ...s, [k]: value }));
  const deps = (v.depends_on as string[]) ?? [];
  const candidates = items.filter((i) => i.id !== item?.id);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const data = {
      ...v,
      description: (v.description as string)?.trim() || null,
      findings: (v.findings as string)?.trim() || null,
      resolution: (v.resolution as string)?.trim() || null,
      severity: v.severity || null,
      due_on: v.due_on || null,
      cost_impact: typeof v.cost_impact === "string" ? toNumber(v.cost_impact) : v.cost_impact,
    };
    save.mutate(
      { id: item?.id, data },
      {
        onSuccess: () => {
          toast.success(item ? "DD item updated" : "DD item added");
          onOpenChange(false);
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={item ? "Edit DD item" : "New DD item"}
      description="An item cannot be completed while an item it depends on is still open."
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" type="submit" form="dd-item-form" loading={save.isPending} disabled={!(v.title as string)?.trim()}>
            Save
          </Button>
        </>
      }
    >
      <form id="dd-item-form" onSubmit={submit} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label="Title" required className="col-span-2">
          <Input value={(v.title as string) ?? ""} onChange={(e) => set("title", e.target.value)} />
        </Field>
        <Field label="Suite" hint="When this document is needed from one suite">
          <Input value={(v.suite as string) ?? ""} onChange={(e) => set("suite", e.target.value)} placeholder="e.g. 104" />
        </Field>
        <Field label="Category">
          <Select value={(v.category as string) ?? "general"} onChange={(e) => set("category", e.target.value)} options={CATEGORY_ORDER.map((c) => ({ value: c, label: DD_CATEGORY_LABELS[c] }))} />
        </Field>
        <Field label="Status">
          <Select value={(v.status as string) ?? "not_started"} onChange={(e) => set("status", e.target.value)} options={DD_STATUSES.map((s) => ({ value: s, label: titleCase(s) }))} />
        </Field>
        <Field label="Owner">
          <UserPicker value={v.owner_id as string | null} onChange={(id) => set("owner_id", id)} />
        </Field>
        <Field label="Due date">
          <Input type="date" value={(v.due_on as string) ?? ""} onChange={(e) => set("due_on", e.target.value)} />
        </Field>
        <Field label="Severity">
          <Select value={(v.severity as string) ?? ""} onChange={(e) => set("severity", e.target.value)} placeholder="Not assessed" options={SEVERITIES.map((s) => ({ value: s, label: titleCase(s) }))} />
        </Field>
        <Field label="Cost impact">
          <Input inputMode="decimal" value={String(v.cost_impact ?? "")} onChange={(e) => set("cost_impact", e.target.value)} />
        </Field>
        <Field label="Source" className="col-span-2">
          <Select
            value={(v.source as string) ?? "manual"}
            onChange={(e) => set("source", e.target.value)}
            options={["manual", "template", "third_party_report", "title", "estoppel", "ai"].map((s) => ({ value: s, label: titleCase(s) }))}
          />
        </Field>
        <Field label="Description" className="col-span-2">
          <Textarea value={(v.description as string) ?? ""} onChange={(e) => set("description", e.target.value)} />
        </Field>
        <Field label="Findings" className="col-span-2">
          <Textarea value={(v.findings as string) ?? ""} onChange={(e) => set("findings", e.target.value)} />
        </Field>
        <Field label="Resolution" className="col-span-2">
          <Textarea value={(v.resolution as string) ?? ""} onChange={(e) => set("resolution", e.target.value)} />
        </Field>
        <Field label="Depends on" className="col-span-2" hint="This item stays locked until these are complete or waived.">
          <div className="max-h-56 space-y-1 overflow-y-auto rounded-md border border-line p-2 scrollbar-thin">
            {candidates.length === 0 && <p className="text-xs text-ink-3">No other items on this contract.</p>}
            {candidates.map((c) => (
              <label key={c.id} className="flex items-center gap-2 text-sm">
                <Checkbox checked={deps.includes(c.id)} onChange={(on) => set("depends_on", on ? [...deps, c.id] : deps.filter((x) => x !== c.id))} label={c.title} />
                <span className="flex-1 truncate">{c.title}</span>
                <DDStatusBadge status={c.status} />
              </label>
            ))}
          </div>
        </Field>
      </form>
      {item && (
        <div className="mt-6 border-t border-line pt-4">
          <h3 className="mb-2 text-sm font-semibold text-ink">Files</h3>
          <RecordDocuments entityType="dd_item" entityId={item.id} />
        </div>
      )}
    </Sheet>
  );
}

export function DDTab({ contract }: { contract: Contract }) {
  const { can } = useAuth();
  const { data, isLoading } = useDDItems(contract.id);
  const { data: templates } = useTemplates();
  const apply = useApplyTemplate(contract.id);
  const save = useSaveDDItem(contract.id);
  const remove = useDeleteDDItem();
  const escalate = useEscalateDDItem();
  const saveRisk = useSaveRisk(contract.id);
  const [template, setTemplate] = useState("");
  const [editing, setEditing] = useState<DDItem | null>(null);
  const [creating, setCreating] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [pasteBusy, setPasteBusy] = useState(false);
  const [escalating, setEscalating] = useState<DDItem | null>(null);
  const [escalateNote, setEscalateNote] = useState("");
  const [deleting, setDeleting] = useState<DDItem | null>(null);
  const [splitting, setSplitting] = useState<DDItem | null>(null);
  const [splitText, setSplitText] = useState("");
  const qc = useQueryClient();
  const split = useMutation({
    mutationFn: (b: { id: string; suites?: string[] }) => api.post(`/dd-items/${b.id}/split-by-suite`, { suites: b.suites }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["contracts"] });
      toast.success("Split by suite");
      setSplitting(null);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const editable = can("contracts", "edit") && !["closed", "terminated"].includes(contract.status);

  const items = useMemo(() => data ?? [], [data]);
  const groups = useMemo(() => {
    const by = new Map<string, DDItem[]>();
    for (const i of items) by.set(i.category, [...(by.get(i.category) ?? []), i]);
    const rank = (c: string) => (CATEGORY_ORDER.includes(c) ? CATEGORY_ORDER.indexOf(c) : CATEGORY_ORDER.length);
    return Array.from(by.entries()).sort(([a], [b]) => rank(a) - rank(b));
  }, [items]);
  const done = items.filter((i) => i.status === "complete" || i.status === "waived").length;
  const openHigh = items.filter((i) => !["complete", "waived"].includes(i.status) && (i.severity === "high" || i.severity === "critical"));
  const overdue = items.filter((i) => i.is_overdue);

  const setStatus = (i: DDItem, status: string) =>
    save.mutate({ id: i.id, data: { status } }, { onSuccess: () => toast.success(`${i.title}: ${titleCase(status)}`), onError: (e) => toast.error(errorMessage(e)) });

  const toRisk = (i: DDItem) =>
    saveRisk.mutate(
      {
        data: {
          title: i.title,
          description: i.findings,
          category: (RISK_CATEGORIES as readonly string[]).includes(i.category) ? i.category : "other",
          severity: i.severity ?? "medium",
          source_type: "dd_item",
          source_id: i.id,
          cost_impact: i.cost_impact,
          owner_id: i.owner_id,
        },
      },
      { onSuccess: () => toast.success("Added to the risk register"), onError: (e) => toast.error(errorMessage(e)) },
    );

  const importPasted = async () => {
    const rows = parseWorkbookRows(pasteText);
    if (rows.length === 0) {
      toast.error("Nothing to import. Paste rows copied from the workbook tab.");
      return;
    }
    setPasteBusy(true);
    try {
      const r = await api.post<{ created: number; filled: number; unchanged: number; conflicts: number }>(`/contracts/${contract.id}/dd-items/workbook`, {
        rows: rows.map(({ title, status, due_on, description, suite }) => ({ title, status, due_on, description, suite })),
      });
      qc.invalidateQueries({ queryKey: ["contracts", contract.id] });
      toast.success(`${r.created} added, ${r.filled} filled in, ${r.unchanged} unchanged` + (r.conflicts ? `, ${r.conflicts} conflict${r.conflicts === 1 ? "" : "s"} to settle` : ""));
      setPasting(false);
      setPasteText("");
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setPasteBusy(false);
    }
  };

  if (isLoading) return <Skeleton className="h-48 w-full" />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-[260px] items-center gap-3">
          <Progress value={items.length ? (done / items.length) * 100 : 0} className="w-40" tone="accent" />
          <span className="text-sm text-ink-2 tabular">
            {done} of {items.length} complete
          </span>
          {openHigh.length > 0 && <Badge tone="red">{openHigh.length} open high-severity</Badge>}
          {overdue.length > 0 && <Badge tone="amber">{overdue.length} overdue</Badge>}
        </div>
        {editable && (
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={template}
              onChange={(e) => setTemplate(e.target.value)}
              placeholder="Lease type / template"
              options={(templates ?? [])
                .filter((t) => t.is_active)
                .sort((a, b) => Number(/lease/i.test(b.name)) - Number(/lease/i.test(a.name)))
                .map((t) => ({ value: t.id, label: t.name }))}
              className="w-60"
            />
            <Button
              size="sm"
              loading={apply.isPending}
              onClick={() =>
                apply.mutate(template || null, {
                  onSuccess: (r) => toast.success(r.length ? `${r.length} items added from template` : "Checklist already has every template item"),
                  onError: (e) => toast.error(errorMessage(e)),
                })
              }
            >
              <ClipboardList /> Apply checklist
            </Button>
            <Button size="sm" onClick={() => setPasting(true)}>
              <ClipboardPaste /> Paste workbook tab
            </Button>
            <Button size="sm" onClick={() => setCreating(true)}>
              <Plus /> Add item
            </Button>
          </div>
        )}
      </div>

      <WorkbookLinkCard contractId={contract.id} editable={editable} />
      <ConflictsCard contractId={contract.id} editable={editable} />
      {items.length > 0 && <DocumentStatusCard contractId={contract.id} />}

      {items.length === 0 ? (
        <Card>
          <EmptyState
            icon={<ClipboardList />}
            title="No diligence items"
            description="The checklist is created from the property-type template when the contract is executed, or apply a template now."
          />
        </Card>
      ) : (
        groups.map(([category, rows]) => {
          const groupDone = rows.filter((i) => i.status === "complete" || i.status === "waived").length;
          return (
            <Card key={category} className="overflow-hidden">
              <CardHeader title={DD_CATEGORY_LABELS[category] ?? titleCase(category)} description={`${groupDone} of ${rows.length} complete`} />
              <ul className="divide-y divide-line">
                {rows.map((i) => {
                  const locked = i.blocked_by.length > 0;
                  const isDone = i.status === "complete" || i.status === "waived";
                  return (
                    <li key={i.id} className={cn("grid grid-cols-1 gap-2 px-4 py-2.5 md:grid-cols-[150px_minmax(0,1fr)_170px_auto] md:items-center", isDone && "opacity-70", i.is_overdue && "bg-negative-soft/30")}>
                      <div onClick={(e) => e.stopPropagation()}>
                        {editable ? (
                          <select
                            value={i.status}
                            onChange={(e) => setStatus(i, e.target.value)}
                            aria-label="Status"
                            className="h-7 w-full rounded-md border border-line-strong/80 bg-surface px-1.5 text-xs text-ink focus:outline-none"
                          >
                            {DD_STATUSES.map((s) => (
                              <option key={s} value={s} disabled={s === "complete" && locked}>
                                {titleCase(s)}
                                {s === "complete" && locked ? " (locked)" : ""}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <DDStatusBadge status={i.status} />
                        )}
                      </div>
                      <div className="min-w-0">
                        <button type="button" className={cn("text-left text-sm font-medium text-ink hover:underline", isDone && "line-through decoration-ink-3/50")} onClick={() => editable && setEditing(i)}>
                          {i.title}
                        </button>
                        {i.suite && <span className="ml-2 rounded bg-subtle px-1.5 py-0.5 text-[11px] font-medium text-ink-2">Suite {i.suite}</span>}
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-3">
                          {i.severity && <StatusBadge status={i.severity} />}
                          {locked && (
                            <Tooltip content={i.blocked_by.map((b) => `${b.title} (${titleCase(b.status)})`).join(", ")}>
                              <span className="flex items-center gap-1 text-caution">
                                <Lock className="size-3" /> Waiting on {i.blocked_by.length === 1 ? i.blocked_by[0].title : `${i.blocked_by.length} items`}
                              </span>
                            </Tooltip>
                          )}
                          {i.escalation_level > 0 && (
                            <span className="flex items-center gap-1 text-negative">
                              <Flag className="size-3" /> Escalated{i.escalation_level > 1 ? ` ×${i.escalation_level}` : ""}
                            </span>
                          )}
                          {i.cost_impact != null && <span className="tabular">Cost impact {formatCurrency(i.cost_impact)}</span>}
                          {i.source !== "template" && <span>{titleCase(i.source)}</span>}
                        </div>
                        {i.findings && <p className="mt-1 line-clamp-2 text-xs text-ink-2">{i.findings}</p>}
                        {i.resolution && <p className="mt-0.5 text-xs text-positive">Resolution: {i.resolution}</p>}
                      </div>
                      <div className="text-xs">
                        <p className={cn("tabular", i.is_overdue ? "font-medium text-negative" : "text-ink-2")}>
                          {i.due_on ? `Due ${formatDate(i.due_on)}` : "No due date"}
                          {i.is_overdue && <AlertTriangle className="ml-1 inline size-3" />}
                        </p>
                        {i.owner_name && (
                          <p className="mt-0.5 flex items-center gap-1 text-ink-3">
                            <Avatar name={i.owner_name} size={16} /> {i.owner_name}
                          </p>
                        )}
                      </div>
                      {editable ? (
                        <Menu>
                          <MenuTrigger asChild>
                            <Button size="icon-sm" variant="ghost" aria-label="Item actions">
                              <MoreHorizontal />
                            </Button>
                          </MenuTrigger>
                          <MenuContent width={210}>
                            <MenuItem icon={<Pencil />} onSelect={() => setEditing(i)}>
                              Edit…
                            </MenuItem>
                            <MenuItem icon={<Rows3 />} onSelect={() => { setSplitText(""); setSplitting(i); }}>
                              Split by suite…
                            </MenuItem>
                            <MenuItem
                              icon={<Flag />}
                              onSelect={() => {
                                setEscalateNote("");
                                setEscalating(i);
                              }}
                            >
                              Escalate…
                            </MenuItem>
                            <MenuItem icon={<ShieldAlert />} onSelect={() => toRisk(i)}>
                              Add to risk register
                            </MenuItem>
                            <MenuSeparator />
                            <MenuItem icon={<Trash2 />} destructive onSelect={() => setDeleting(i)}>
                              Remove
                            </MenuItem>
                          </MenuContent>
                        </Menu>
                      ) : (
                        <span />
                      )}
                    </li>
                  );
                })}
              </ul>
            </Card>
          );
        })
      )}

      <DDItemSheet open={creating || !!editing} onOpenChange={(o) => { if (!o) { setCreating(false); setEditing(null); } }} contractId={contract.id} item={editing} items={items} />

      <Dialog
        open={!!escalating}
        onOpenChange={(o) => !o && setEscalating(null)}
        title="Escalate DD item"
        description={escalating ? `${escalating.title} — alerts the owner's manager or the contract coordinator.` : undefined}
        footer={
          <>
            <Button onClick={() => setEscalating(null)}>Cancel</Button>
            <Button
              variant="primary"
              disabled={!escalateNote.trim()}
              loading={escalate.isPending}
              onClick={() =>
                escalating &&
                escalate.mutate(
                  { id: escalating.id, note: escalateNote.trim() },
                  { onSuccess: () => { toast.success("Escalated"); setEscalating(null); }, onError: (e) => toast.error(errorMessage(e)) },
                )
              }
            >
              Escalate
            </Button>
          </>
        }
      >
        <Field label="Reason" required>
          <Textarea value={escalateNote} onChange={(e) => setEscalateNote(e.target.value)} />
        </Field>
      </Dialog>

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Remove this DD item?"
        description="The item is archived and kept in the audit trail."
        confirmLabel="Remove"
        destructive
        loading={remove.isPending}
        onConfirm={() =>
          deleting &&
          remove.mutate(deleting.id, { onSuccess: () => { toast.success("Item removed"); setDeleting(null); }, onError: (e) => toast.error(errorMessage(e)) })
        }
      />

      <Dialog
        open={pasting}
        onOpenChange={setPasting}
        title="Paste workbook tab"
        description="Copy the rows from the checklist workbook (Item, Status, Due date, Notes, Suite) and paste them here. Each row becomes a checklist item."
        footer={
          <>
            <Button onClick={() => setPasting(false)}>Cancel</Button>
            <Button variant="primary" loading={pasteBusy} disabled={!pasteText.trim()} onClick={importPasted}>
              Add items
            </Button>
          </>
        }
      >
        <Textarea rows={10} value={pasteText} onChange={(e) => setPasteText(e.target.value)} placeholder="Paste rows here: Item, Status, Due date, Notes" className="font-mono text-xs" />
      </Dialog>

      <Dialog
        open={!!splitting}
        onOpenChange={(o) => !o && setSplitting(null)}
        title={`Split "${splitting?.title ?? ""}" by suite`}
        description="One item per suite, so the document stays open until every suite's copy is in. Leave empty to use the property's suites."
        footer={
          <>
            <Button onClick={() => setSplitting(null)}>Cancel</Button>
            <Button
              variant="primary"
              loading={split.isPending}
              onClick={() => splitting && split.mutate({ id: splitting.id, suites: splitText.split(/[,\n]/).map((x) => x.trim()).filter(Boolean) })}
            >
              Split
            </Button>
          </>
        }
      >
        <Field label="Suites" hint="Comma or line separated, e.g. 101, 102, 103">
          <Textarea rows={3} value={splitText} onChange={(e) => setSplitText(e.target.value)} />
        </Field>
      </Dialog>
    </div>
  );
}

interface DocPart { id: string; suite: string | null; tenant: string | null; status: string; done: boolean }
interface DocStatus { document: string; source: string; total: number; done: number; complete: boolean; open: DocPart[] }

/** Per document: how many suites are in, and which suites still owe it. */
function DocumentStatusCard({ contractId }: { contractId: string }) {
  const { data } = useQuery({
    queryKey: ["contracts", contractId, "dd-items", "document-status"],
    queryFn: () => api.get<{ documents: DocStatus[]; complete: number; total: number; open_suites: { suite: string; documents: string[] }[] }>(`/contracts/${contractId}/document-status`),
  });
  const perSuite = (data?.documents ?? []).filter((d) => d.total > 1);
  if (!data || !perSuite.length) return null;
  return (
    <Card>
      <CardHeader
        title="By suite"
        description={data.open_suites.length ? `${data.open_suites.length} suite${data.open_suites.length === 1 ? "" : "s"} still owe documents` : "Every suite's documents are in"}
      />
      <ul className="divide-y divide-line">
        {perSuite.map((d) => (
          <li key={d.document + d.source} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
            <span className="font-medium text-ink">{d.document}</span>
            <span className="flex flex-wrap items-center gap-2 text-xs">
              <Badge tone={d.complete ? "green" : "amber"}>{d.done} of {d.total} in</Badge>
              {d.open.map((p) => (
                <span key={p.id} className="rounded bg-subtle px-1.5 py-0.5 text-ink-2">
                  Open: {p.suite ? `Suite ${p.suite}` : p.tenant}{p.suite && p.tenant ? ` (${p.tenant})` : ""}
                </span>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

interface Conflict { id: string; item_title: string; suite: string | null; field: string; crm_value: string | null; sheet_value: string | null; source: string; created_at: string }
const FIELD_LABELS: Record<string, string> = { status: "Status", due_on: "Due date", description: "Notes" };
const show = (field: string, v: string | null) => (v == null ? "blank" : field === "status" ? titleCase(v.replace(/ \(row \d+\)$/, "")) + (v.match(/ \(row \d+\)$/)?.[0] ?? "") : v);

/** Where the workbook and the CRM disagree. Nothing is overwritten until someone picks a side. */
function ConflictsCard({ contractId, editable }: { contractId: string; editable: boolean }) {
  const qc = useQueryClient();
  const { data = [] } = useQuery({ queryKey: ["contracts", contractId, "worksheet-conflicts"], queryFn: () => api.get<Conflict[]>(`/contracts/${contractId}/worksheet-conflicts`) });
  const settle = useMutation({
    mutationFn: (b: { id: string; resolution: "crm" | "sheet" }) => api.post(`/worksheet-conflicts/${b.id}/resolve`, { resolution: b.resolution }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["contracts", contractId] }),
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!data.length) return null;
  return (
    <Card className="border-amber-300">
      <CardHeader title={`Workbook conflicts (${data.length})`} description="The sheet and the CRM disagree. Nothing changes until someone picks which one is right." />
      <ul className="divide-y divide-line">
        {data.map((c) => {
          const twoRows = / \(row \d+\)$/.test(c.sheet_value ?? "");
          return (
            <li key={c.id} className="grid gap-2 px-4 py-2.5 text-sm md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
              <div>
                <p className="font-medium text-ink">
                  {c.item_title}{c.suite ? ` · Suite ${c.suite}` : ""} <span className="font-normal text-ink-3">· {FIELD_LABELS[c.field] ?? c.field}</span>
                </p>
                <p className="text-xs text-ink-2">
                  {twoRows ? "Sheet" : "CRM"}: <b>{show(c.field, c.crm_value)}</b> · Sheet: <b>{show(c.field, c.sheet_value)}</b>
                  <span className="text-ink-3"> · {c.source}</span>
                </p>
              </div>
              {editable && (
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => settle.mutate({ id: c.id, resolution: "crm" })}>{twoRows ? "Settled" : "Keep CRM"}</Button>
                  {!twoRows && <Button size="sm" variant="primary" onClick={() => settle.mutate({ id: c.id, resolution: "sheet" })}>Use sheet</Button>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
