"use client";

import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { ApiError, errorMessage } from "@/lib/api";
import { toNumber } from "@/lib/utils";

import {
  LEASE_TYPE_LABELS, LISTING_STATUS_LABELS, LISTING_STATUSES, PROPERTY_STATUSES, PROPERTY_TYPE_LABELS, PROPERTY_TYPES,
  TENANT_CREDIT_LABELS, useSaveProperty, type Property,
} from "./api";

const TEXT = ["name", "address_line", "city", "state", "postal_code", "county", "tenant_name", "zoning", "flood_zone", "notes"] as const;
const NUM = ["asking_price", "noi", "occupancy_pct", "wale_years", "building_area_sf", "land_area_acres", "last_sale_price"] as const;
const INT = ["year_built", "traffic_count"] as const;
const DATES = ["lease_expiration", "listed_on", "last_sale_date"] as const;
const PICK = ["property_type", "status", "listing_status", "tenant_credit", "lease_type"] as const;

const opts = (keys: readonly string[], labels: Record<string, string>) => keys.map((k) => ({ value: k, label: labels[k] ?? k }));
const titleCase = (s: string) => s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

/** Create or edit a property: address, price, NOI, lease and listing status. */
export function PropertySheet({
  open, onOpenChange, property, onSaved,
}: { open: boolean; onOpenChange: (o: boolean) => void; property?: Property | null; onSaved?: (p: Property) => void }) {
  const save = useSaveProperty(property?.id);
  const [f, setF] = useState<Record<string, string>>({});
  const [dupes, setDupes] = useState<{ id: string; address_line: string; city: string | null }[]>([]);
  const set = (k: string) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  useEffect(() => {
    if (!open) return;
    const p = (property ?? {}) as Record<string, unknown>;
    const next: Record<string, string> = {};
    for (const k of [...TEXT, ...NUM, ...INT, ...DATES, ...PICK]) next[k] = p[k] == null ? "" : String(p[k]);
    next.property_type ||= "other";
    next.status ||= "tracked";
    next.listing_status ||= "off_market";
    setF(next);
    setDupes([]);
  }, [open, property]);

  const cap = (() => {
    const noi = toNumber(f.noi ?? ""), price = toNumber(f.asking_price ?? "");
    return noi != null && price ? ((noi / price) * 100).toFixed(2) : null;
  })();

  const submit = (e: FormEvent, force = false) => {
    e.preventDefault();
    const body: Record<string, unknown> = {};
    for (const k of TEXT) body[k] = f[k]?.trim() || null;
    for (const k of NUM) body[k] = toNumber(f[k] ?? "");
    for (const k of INT) {
      const n = toNumber(f[k] ?? "");
      body[k] = n == null ? null : Math.round(n);
    }
    for (const k of DATES) body[k] = f[k] || null;
    for (const k of PICK) body[k] = f[k] || null;
    body.address_line = f.address_line.trim();
    if (body.state) body.state = String(body.state).toUpperCase();
    save.mutate(
      { data: body, force },
      {
        onSuccess: (p) => {
          toast.success(property ? "Property saved" : "Property added");
          onOpenChange(false);
          onSaved?.(p);
        },
        onError: (err) => {
          const d = err instanceof ApiError ? (err.detail as { duplicates?: typeof dupes } | undefined) : undefined;
          if (d?.duplicates?.length) setDupes(d.duplicates);
          else toast.error(errorMessage(err));
        },
      },
    );
  };

  const text = (k: string, label: string, ph?: string) => (
    <Field label={label} required={k === "address_line"}>
      <Input value={f[k] ?? ""} onChange={set(k)} placeholder={ph} />
    </Field>
  );
  const num = (k: string, label: string) => (
    <Field label={label}>
      <Input type="number" step="any" value={f[k] ?? ""} onChange={set(k)} />
    </Field>
  );
  const date = (k: string, label: string) => (
    <Field label={label}>
      <Input type="date" value={f[k] ?? ""} onChange={set(k)} />
    </Field>
  );
  const pick = (k: string, label: string, options: { value: string; label: string }[], empty?: string) => (
    <Field label={label}>
      <Select value={f[k] ?? ""} onChange={set(k)} options={options} placeholder={empty} />
    </Field>
  );
  const Section = ({ title }: { title: string }) => <p className="pt-2 text-xs font-semibold uppercase tracking-wide text-ink-3">{title}</p>;

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={property ? "Edit property" : "Add property"}
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" type="submit" form="property-form" loading={save.isPending} disabled={!f.address_line?.trim()}>
            Save
          </Button>
        </>
      }
    >
      <form id="property-form" onSubmit={(e) => submit(e)} className="space-y-4">
        {dupes.length > 0 && (
          <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-ink-2">
            <p className="font-medium text-ink">A property with this address already exists:</p>
            <ul className="mt-1 list-disc pl-5">
              {dupes.map((d) => (
                <li key={d.id}>
                  <a href={`/properties/${d.id}`} className="text-accent hover:underline">{[d.address_line, d.city].filter(Boolean).join(", ")}</a>
                </li>
              ))}
            </ul>
            <Button size="sm" className="mt-2" onClick={(e) => submit(e, true)}>Add it anyway</Button>
          </div>
        )}
        <Section title="Address" />
        {text("name", "Name", "Murphy USA Denton")}
        {text("address_line", "Street address")}
        <div className="grid gap-4 sm:grid-cols-2">
          {text("city", "City")}
          {text("state", "State", "TX")}
          {text("postal_code", "ZIP")}
          {text("county", "County")}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {pick("property_type", "Property type", opts(PROPERTY_TYPES, PROPERTY_TYPE_LABELS))}
          {pick("status", "Our status", PROPERTY_STATUSES.map((s) => ({ value: s, label: titleCase(s) })))}
        </div>

        <Section title="Price and income" />
        <div className="grid gap-4 sm:grid-cols-2">
          {num("asking_price", "Asking price ($)")}
          {num("noi", "NOI ($ / year)")}
        </div>
        <p className="text-xs text-ink-3">Cap rate: {cap ? `${cap}%` : "fill in price and NOI"}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          {num("occupancy_pct", "Occupancy (%)")}
          {num("building_area_sf", "Building SF")}
          {num("land_area_acres", "Land (acres)")}
          {num("year_built", "Year built")}
        </div>

        <Section title="Lease" />
        {text("tenant_name", "Main tenant")}
        <div className="grid gap-4 sm:grid-cols-2">
          {pick("tenant_credit", "Tenant credit", opts(Object.keys(TENANT_CREDIT_LABELS), TENANT_CREDIT_LABELS), "Not set")}
          {pick("lease_type", "Lease type", opts(Object.keys(LEASE_TYPE_LABELS), LEASE_TYPE_LABELS), "Not set")}
          {date("lease_expiration", "Lease ends")}
          {num("wale_years", "Lease term left (years)")}
        </div>

        <Section title="Listing" />
        <div className="grid gap-4 sm:grid-cols-2">
          {pick("listing_status", "Listing status", opts(LISTING_STATUSES, LISTING_STATUS_LABELS))}
          {date("listed_on", "Listed on")}
        </div>
        <p className="text-xs text-ink-3">A listing can go active only after its brochure is approved (on the property page).</p>

        <Section title="Site" />
        <div className="grid gap-4 sm:grid-cols-2">
          {text("zoning", "Zoning")}
          {text("flood_zone", "Flood zone")}
          {num("traffic_count", "Traffic count")}
          {num("last_sale_price", "Last sale price ($)")}
          {date("last_sale_date", "Last sale date")}
        </div>
        <Field label="Notes">
          <Textarea rows={3} value={f.notes ?? ""} onChange={set("notes")} />
        </Field>
      </form>
    </Sheet>
  );
}
