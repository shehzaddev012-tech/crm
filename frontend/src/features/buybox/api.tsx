"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, CircleHelp, Pencil, Plus, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Sheet } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/misc";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatCurrency, formatNumber, toNumber } from "@/lib/utils";

import { PROPERTY_TYPE_LABELS, PROPERTY_TYPES } from "@/features/properties/api";

import { INTEREST_LABELS, INTEREST_TONES, InterestStatus } from "./interests";

export const TENANT_CREDIT_LABELS: Record<string, string> = {
  investment_grade: "Investment grade", national: "National", regional: "Regional", local: "Local",
};
export const LEASE_TYPE_LABELS: Record<string, string> = {
  absolute_nnn: "Absolute NNN", nnn: "NNN", ground_lease: "Ground lease", modified_gross: "Modified gross", gross: "Gross",
};
export const RESULT_LABELS: Record<string, string> = { pass: "Fits", insufficient_data: "Needs data", fail: "Does not fit" };
export const RESULT_TONES: Record<string, "green" | "amber" | "red"> = { pass: "green", insufficient_data: "amber", fail: "red" };

export interface BuyBox {
  id: string;
  name: string;
  person_id: string | null;
  organization_id: string | null;
  buyer_label: string | null;
  buyer_href: string | null;
  is_active: boolean;
  states: string[];
  cities: string[];
  counties: string[];
  property_types: string[];
  min_price: number | null;
  max_price: number | null;
  min_cap_rate: number | null;
  max_cap_rate: number | null;
  min_building_sf: number | null;
  max_building_sf: number | null;
  tenant_credit: string[];
  lease_types: string[];
  min_lease_years: number | null;
  min_occupancy_pct: number | null;
  tenant_notes: string | null;
  notes: string | null;
  updated_at: string;
}

export interface Check { key: string; label: string; state: "pass" | "fail" | "unknown"; detail: string }
export interface PropertyMatch {
  property_id: string; property_label: string; city: string | null; state: string | null; property_type: string | null;
  status: string; asking_price: number | null; cap_rate: number | null; result: string; checks: Check[];
}
export interface BuyerMatch {
  buy_box_id: string; buy_box_name: string; person_id: string | null; organization_id: string | null;
  buyer_label: string | null; buyer_href: string | null; result: string; checks: Check[];
  interest_id: string | null; interest_status: string | null;
}

type Owner = { personId?: string; organizationId?: string };

export function useBuyBoxes(o: Owner) {
  const params = { person_id: o.personId, organization_id: o.organizationId };
  return useQuery({ queryKey: ["buy-boxes", params], queryFn: () => api.get<BuyBox[]>("/buy-boxes", params) });
}
export function useBuyBox(id: string) {
  return useQuery({ queryKey: ["buy-boxes", id], queryFn: () => api.get<BuyBox>(`/buy-boxes/${id}`) });
}
export function useBuyBoxProperties(id: string, includeFail: boolean) {
  return useQuery({
    queryKey: ["buy-boxes", id, "properties", includeFail],
    queryFn: () => api.get<PropertyMatch[]>(`/buy-boxes/${id}/properties`, { include_fail: includeFail || undefined }),
  });
}
export function usePropertyBuyers(propertyId: string, enabled = true) {
  return useQuery({
    queryKey: ["buy-boxes", "property", propertyId],
    queryFn: () => api.get<BuyerMatch[]>(`/properties/${propertyId}/buyers`),
    enabled,
  });
}

/** One-line summary of what a buy box asks for. */
export function criteriaSummary(b: BuyBox): string {
  const range = (lo: number | null, hi: number | null, f: (n: number) => string) =>
    lo != null && hi != null ? `${f(lo)}–${f(hi)}` : lo != null ? `${f(lo)}+` : hi != null ? `up to ${f(hi)}` : null;
  return [
    [...b.states, ...b.cities, ...b.counties].join(", ") || null,
    b.property_types.map((t) => PROPERTY_TYPE_LABELS[t] ?? t).join(", ") || null,
    range(b.min_price, b.max_price, (n) => formatCurrency(n, { compact: true })),
    range(b.min_cap_rate, b.max_cap_rate, (n) => `${n}%`) && `${range(b.min_cap_rate, b.max_cap_rate, (n) => `${n}%`)} cap`,
    b.lease_types.map((t) => LEASE_TYPE_LABELS[t]).join(", ") || null,
  ].filter(Boolean).join(" · ") || "No criteria set yet";
}

export function ChecksList({ checks }: { checks: Check[] }) {
  if (!checks.length) return <p className="text-xs text-ink-3">No criteria set.</p>;
  return (
    <ul className="space-y-1 text-xs">
      {checks.map((c) => (
        <li key={c.key} className="flex items-start gap-1.5">
          {c.state === "pass" ? (
            <Check className="mt-0.5 size-3.5 shrink-0 text-green-600" />
          ) : c.state === "fail" ? (
            <X className="mt-0.5 size-3.5 shrink-0 text-negative" />
          ) : (
            <CircleHelp className="mt-0.5 size-3.5 shrink-0 text-amber-600" />
          )}
          <span>
            <span className="font-medium text-ink">{c.label}:</span> <span className="text-ink-2">{c.detail}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
const toggle = (xs: string[], x: string) => (xs.includes(x) ? xs.filter((y) => y !== x) : [...xs, x]);

function Ticks({ options, labels, value, onChange }: { options: readonly string[]; labels: Record<string, string>; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-2">
      {options.map((o) => (
        <label key={o} className="flex cursor-pointer items-center gap-1.5 text-sm text-ink-2">
          <Checkbox checked={value.includes(o)} onChange={() => onChange(toggle(value, o))} label={labels[o]} />
          {labels[o] ?? o}
        </label>
      ))}
    </div>
  );
}

export function BuyBoxSheet({
  open, onOpenChange, box, owner,
}: { open: boolean; onOpenChange: (o: boolean) => void; box?: BuyBox | null; owner: Owner }) {
  const qc = useQueryClient();
  const [f, setF] = useState<Record<string, string>>({});
  const [types, setTypes] = useState<string[]>([]);
  const [credit, setCredit] = useState<string[]>([]);
  const [leases, setLeases] = useState<string[]>([]);
  const [active, setActive] = useState(true);
  const set = (k: string) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => (box ? api.patch<BuyBox>(`/buy-boxes/${box.id}`, body) : api.post<BuyBox>("/buy-boxes", body)),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["buy-boxes"] }),
  });

  useEffect(() => {
    if (!open) return;
    const s = (n: number | null | undefined) => (n == null ? "" : String(n));
    setF({
      name: box?.name ?? "", states: box?.states.join(", ") ?? "", cities: box?.cities.join(", ") ?? "", counties: box?.counties.join(", ") ?? "",
      min_price: s(box?.min_price), max_price: s(box?.max_price), min_cap_rate: s(box?.min_cap_rate), max_cap_rate: s(box?.max_cap_rate),
      min_building_sf: s(box?.min_building_sf), max_building_sf: s(box?.max_building_sf), min_lease_years: s(box?.min_lease_years),
      min_occupancy_pct: s(box?.min_occupancy_pct), tenant_notes: box?.tenant_notes ?? "", notes: box?.notes ?? "",
    });
    setTypes(box?.property_types ?? []);
    setCredit(box?.tenant_credit ?? []);
    setLeases(box?.lease_types ?? []);
    setActive(box?.is_active ?? true);
  }, [open, box]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const occ = toNumber(f.min_occupancy_pct ?? "");
    const body: Record<string, unknown> = {
      name: f.name.trim(), is_active: active,
      states: list(f.states).map((x) => x.toUpperCase()), cities: list(f.cities), counties: list(f.counties), property_types: types,
      min_price: toNumber(f.min_price), max_price: toNumber(f.max_price), min_cap_rate: toNumber(f.min_cap_rate), max_cap_rate: toNumber(f.max_cap_rate),
      min_building_sf: toNumber(f.min_building_sf), max_building_sf: toNumber(f.max_building_sf),
      tenant_credit: credit, lease_types: leases, min_lease_years: toNumber(f.min_lease_years), min_occupancy_pct: occ == null ? null : Math.round(occ),
      tenant_notes: f.tenant_notes.trim() || null, notes: f.notes.trim() || null,
    };
    if (!box) Object.assign(body, { person_id: owner.personId ?? null, organization_id: owner.organizationId ?? null });
    save.mutate(body, {
      onSuccess: () => {
        toast.success(box ? "Buying criteria saved" : "Buying criteria added");
        onOpenChange(false);
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  const num = (k: string, label: string, step = "any") => (
    <Field label={label}>
      <Input type="number" min="0" step={step} value={f[k] ?? ""} onChange={set(k)} />
    </Field>
  );

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={box ? "Edit buying criteria" : "Add buying criteria"}
      description="Leave a criterion empty to ignore it. Properties are checked against every criterion you fill in."
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" type="submit" form="buy-box-form" loading={save.isPending} disabled={!f.name?.trim()}>
            Save
          </Button>
        </>
      }
    >
      <form id="buy-box-form" onSubmit={submit} className="space-y-5">
        <Field label="Name" required>
          <Input value={f.name ?? ""} onChange={set("name")} placeholder="Texas NNN retail, $1–5M" />
        </Field>
        <label className="flex cursor-pointer items-center gap-2 text-sm text-ink-2">
          <Checkbox checked={active} onChange={setActive} label="Active" /> Active (used for matching)
        </label>
        <div className="space-y-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-3">Where</p>
          <Field label="States" hint="Comma separated, e.g. TX, OK">
            <Input value={f.states ?? ""} onChange={set("states")} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Cities"><Input value={f.cities ?? ""} onChange={set("cities")} /></Field>
            <Field label="Counties"><Input value={f.counties ?? ""} onChange={set("counties")} /></Field>
          </div>
        </div>
        <div className="space-y-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-3">What</p>
          <Ticks options={PROPERTY_TYPES} labels={PROPERTY_TYPE_LABELS} value={types} onChange={setTypes} />
          <div className="grid gap-4 sm:grid-cols-2">
            {num("min_price", "Min price ($)")}
            {num("max_price", "Max price ($)")}
            {num("min_cap_rate", "Min cap rate (%)")}
            {num("max_cap_rate", "Max cap rate (%)")}
            {num("min_building_sf", "Min building SF")}
            {num("max_building_sf", "Max building SF")}
          </div>
        </div>
        <div className="space-y-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-3">Tenant and lease</p>
          <Field label="Tenant credit"><Ticks options={Object.keys(TENANT_CREDIT_LABELS)} labels={TENANT_CREDIT_LABELS} value={credit} onChange={setCredit} /></Field>
          <Field label="Lease type"><Ticks options={Object.keys(LEASE_TYPE_LABELS)} labels={LEASE_TYPE_LABELS} value={leases} onChange={setLeases} /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            {num("min_lease_years", "Min lease term left (years)")}
            {num("min_occupancy_pct", "Min occupancy (%)", "1")}
          </div>
          <Field label="Tenant notes"><Textarea rows={2} value={f.tenant_notes ?? ""} onChange={set("tenant_notes")} /></Field>
        </div>
        <Field label="Notes"><Textarea rows={3} value={f.notes ?? ""} onChange={set("notes")} /></Field>
      </form>
    </Sheet>
  );
}

/** Buying criteria for a person or company, on their page. */
export function BuyBoxesCard(owner: Owner) {
  const { can } = useAuth();
  const { data: boxes = [] } = useBuyBoxes(owner);
  const [editing, setEditing] = useState<BuyBox | null | undefined>(undefined);
  if (!can("buybox")) return null;
  return (
    <Card>
      <CardHeader
        title="Buying criteria"
        actions={can("buybox", "create") && (
          <Button size="sm" onClick={() => setEditing(null)}>
            <Plus className="size-3.5" /> Add
          </Button>
        )}
      />
      <CardBody className="space-y-3 text-sm">
        {boxes.length === 0 ? (
          <p className="text-ink-3">No buying criteria yet. Add what this buyer is looking for to match them with properties.</p>
        ) : (
          boxes.map((b) => (
            <div key={b.id} className="flex items-start justify-between gap-3 border-b border-line pb-3 last:border-0 last:pb-0">
              <div className="min-w-0">
                <Link href={`/buy-boxes/${b.id}`} className="font-medium text-ink hover:text-accent">{b.name}</Link>
                {!b.is_active && <Badge tone="neutral" className="ml-2">Inactive</Badge>}
                <p className="mt-0.5 text-xs text-ink-3">{criteriaSummary(b)}</p>
              </div>
              {can("buybox", "edit") && (
                <Button size="icon" variant="ghost" aria-label="Edit" onClick={() => setEditing(b)}>
                  <Pencil className="size-3.5" />
                </Button>
              )}
            </div>
          ))
        )}
      </CardBody>
      <BuyBoxSheet open={editing !== undefined} onOpenChange={(o) => !o && setEditing(undefined)} box={editing} owner={owner} />
    </Card>
  );
}

/** Buyers whose active buying criteria a property fits, on the property page. */
export function MatchingBuyersCard({ propertyId }: { propertyId: string }) {
  const { can } = useAuth();
  const { data = [], isLoading } = usePropertyBuyers(propertyId, can("buybox"));
  if (!can("buybox")) return null;
  return (
    <Card>
      <CardHeader title="Matching buyers" description="Active buying criteria this property fits or may fit." />
      <CardBody className="space-y-3 text-sm">
        {isLoading ? (
          <p className="text-ink-3">Checking…</p>
        ) : data.length === 0 ? (
          <p className="text-ink-3">No buyer&apos;s criteria fit this property.</p>
        ) : (
          data.map((m) => (
            <details key={m.buy_box_id} className="group border-b border-line pb-3 last:border-0 last:pb-0">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2">
                <span className="min-w-0">
                  {m.buyer_href ? (
                    <Link href={m.buyer_href} className="font-medium text-ink hover:text-accent">{m.buyer_label}</Link>
                  ) : (
                    <span className="font-medium text-ink">{m.buyer_label}</span>
                  )}
                  <Link href={`/buy-boxes/${m.buy_box_id}`} className="block truncate text-xs text-ink-3 hover:text-accent">{m.buy_box_name}</Link>
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  {m.interest_status && <Badge tone={INTEREST_TONES[m.interest_status]}>{INTEREST_LABELS[m.interest_status]}</Badge>}
                  <Badge tone={RESULT_TONES[m.result]}>{RESULT_LABELS[m.result]}</Badge>
                </span>
              </summary>
              <div className="mt-2 space-y-2">
                <ChecksList checks={m.checks} />
                <InterestStatus
                  interest={m.interest_id ? { id: m.interest_id, status: m.interest_status! } : null}
                  create={{ property_id: propertyId, person_id: m.person_id, organization_id: m.person_id ? null : m.organization_id, buy_box_id: m.buy_box_id }}
                />
              </div>
            </details>
          ))
        )}
      </CardBody>
    </Card>
  );
}

export const fmtSf = (n: number | null) => (n == null ? null : `${formatNumber(n)} SF`);
