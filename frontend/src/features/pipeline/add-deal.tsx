"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { UserPicker } from "@/components/data/entity-picker";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/dialog";
import { Disclosure } from "@/components/ui/disclosure";
import { Field, Input, Select } from "@/components/ui/input";
import { ApiError, api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { titleCase, toNumber } from "@/lib/utils";

import { PROPERTY_TYPES, PROPERTY_TYPE_LABELS, type Property } from "@/features/properties/api";

import type { Opportunity } from "./api";

interface Duplicate {
  id: string;
  address_line: string;
  city: string | null;
  status: string;
}

const EMPTY = { name: "", city: "", address: "", type: "", price: "", due: "", owner: null as string | null, contact: "", company: "", email: "" };

/**
 * Add a deal the way the team thinks about it: a property name is the only required field.
 * It creates the property record and its deal together, and warns when the property already exists.
 */
export function AddDealSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const qc = useQueryClient();
  const { can } = useAuth();
  const [f, setF] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [duplicates, setDuplicates] = useState<Duplicate[]>([]);

  useEffect(() => {
    if (open) {
      setF(EMPTY);
      setDuplicates([]);
    }
  }, [open]);

  const set = (k: keyof typeof EMPTY, v: string | null) => setF((s) => ({ ...s, [k]: v as never }));

  const submit = async (e: FormEvent | null, force = false) => {
    e?.preventDefault();
    const name = f.name.trim();
    if (!name) return;
    setBusy(true);
    try {
      const price = toNumber(f.price);
      const prop = await api.post<Property>(
        "/properties",
        {
          name,
          address_line: f.address.trim() || name,
          city: f.city.trim() || null,
          property_type: f.type || "other",
          status: "tracked",
          asking_price: price,
          tags: [],
          provenance: { source: "New deal", observed_on: null, confidence: 0.8, verified: false },
        },
        force ? { force: true } : undefined,
      );

      let personId: string | null = null;
      if (f.contact.trim()) {
        const [first, ...rest] = f.contact.trim().split(/\s+/);
        try {
          const p = await api.post<{ id: string }>("/people", {
            first_name: first,
            last_name: rest.join(" ") || null,
            emails: f.email.trim() ? [f.email.trim()] : [],
            phones: [],
            tags: [],
            notes: f.company.trim() ? `Company: ${f.company.trim()}` : null,
          });
          personId = p.id;
        } catch {
          toast.message("The deal was created, but the contact could not be saved. Add it from Contacts.");
        }
      }

      const opp = await api.post<Opportunity>("/opportunities", {
        property_id: prop.id,
        title: name,
        owner_id: f.owner || undefined,
        primary_person_id: personId || undefined,
        price_expectation: price ?? undefined,
        next_action: f.due ? "Initial review" : undefined,
        next_action_at: f.due ? new Date(`${f.due}T12:00:00`).toISOString() : undefined,
        priority: "normal",
      });
      void qc.invalidateQueries({ queryKey: ["opportunities"] });
      void qc.invalidateQueries({ queryKey: ["properties"] });
      toast.success("Deal created");
      onOpenChange(false);
      router.push(`/pipeline/${opp.id}`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.detail && typeof err.detail === "object") {
        setDuplicates((err.detail as { duplicates?: Duplicate[] }).duplicates ?? []);
      } else toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="Add a deal"
      description="Start with what you know. Only the property name is required."
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" type="submit" form="add-deal-form" loading={busy} disabled={!f.name.trim()}>
            Create deal
          </Button>
        </>
      }
    >
      <form id="add-deal-form" onSubmit={(e) => void submit(e)} className="space-y-5">
        {duplicates.length > 0 && (
          <div className="rounded-md border border-caution/30 bg-caution-soft p-3 text-sm">
            <p className="font-medium text-caution">Possible existing property</p>
            <ul className="mt-2 space-y-1">
              {duplicates.map((d) => (
                <li key={d.id}>
                  <Link href={`/properties/${d.id}`} className="font-medium text-accent hover:underline">
                    {d.address_line}
                    {d.city ? `, ${d.city}` : ""}
                  </Link>{" "}
                  <span className="text-ink-3">· {titleCase(d.status)}</span>
                </li>
              ))}
            </ul>
            {can("properties", "approve") ? (
              <Button size="sm" className="mt-3" onClick={() => void submit(null, true)}>
                Create a separate deal
              </Button>
            ) : (
              <p className="mt-2 text-xs text-ink-2">Open the existing property and add the deal there, or ask an approver.</p>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Property name" required className="sm:col-span-2">
            <Input value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Oak Street Plaza" maxLength={100} autoFocus required />
          </Field>
          <Field label="City">
            <Input value={f.city} onChange={(e) => set("city", e.target.value)} placeholder="e.g. Plano" />
          </Field>
          <Field label="Street address">
            <Input value={f.address} onChange={(e) => set("address", e.target.value)} />
          </Field>
          <Field label="Property type">
            <Select
              value={f.type}
              onChange={(e) => set("type", e.target.value)}
              placeholder="To confirm"
              options={PROPERTY_TYPES.map((t) => ({ value: t, label: PROPERTY_TYPE_LABELS[t] }))}
            />
          </Field>
          <Field label="Asking price ($)">
            <Input inputMode="decimal" value={f.price} onChange={(e) => set("price", e.target.value)} placeholder="Optional" />
          </Field>
          <Field label="Assigned to">
            <UserPicker value={f.owner} onChange={(id) => set("owner", id)} placeholder="You" />
          </Field>
          <Field label="Initial review due">
            <Input type="date" value={f.due} onChange={(e) => set("due", e.target.value)} />
          </Field>
        </div>

        <Disclosure label="Contact details" hint="optional">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Contact name"><Input value={f.contact} onChange={(e) => set("contact", e.target.value)} /></Field>
            <Field label="Company or owner LLC"><Input value={f.company} onChange={(e) => set("company", e.target.value)} /></Field>
            <Field label="Email" className="sm:col-span-2"><Input type="email" value={f.email} onChange={(e) => set("email", e.target.value)} /></Field>
          </div>
        </Disclosure>
      </form>
    </Sheet>
  );
}
