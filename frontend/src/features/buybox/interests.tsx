"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select, Textarea } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDate } from "@/lib/utils";

import { OrganizationPicker, PersonPicker } from "@/features/contacts/pickers";
import { AssignCallsDialog } from "@/features/outreach/calls";

export const INTEREST_STATUSES = ["suggested", "contacted", "interested", "touring", "offer", "passed"] as const;
export const INTEREST_LABELS: Record<string, string> = {
  suggested: "Suggested", contacted: "Contacted", interested: "Interested", touring: "Touring", offer: "Making an offer", passed: "Passed",
};
export const INTEREST_TONES: Record<string, "neutral" | "blue" | "green" | "amber" | "red"> = {
  suggested: "neutral", contacted: "blue", interested: "green", touring: "green", offer: "amber", passed: "red",
};
export const PASS_REASON_LABELS: Record<string, string> = {
  price: "Price too high", cap_rate: "Cap rate too low", location: "Location", tenant: "Tenant", lease_term: "Lease term too short",
  size: "Size", property_type: "Wrong property type", timing: "Timing", already_bought: "Already bought something", other: "Other",
};

export interface Interest {
  id: string;
  property_id: string;
  person_id: string | null;
  organization_id: string | null;
  buy_box_id: string | null;
  status: string;
  pass_reason: string | null;
  pass_notes: string | null;
  notes: string | null;
  status_changed_at: string;
  buyer_label: string | null;
  buyer_href: string | null;
  property_label: string | null;
  property_place: string | null;
}

type Filter = { property_id?: string; person_id?: string; organization_id?: string };

export function useInterests(f: Filter, enabled = true) {
  return useQuery({ queryKey: ["property-interests", f], queryFn: () => api.get<Interest[]>("/property-interests", f), enabled });
}

export function useInterestMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (a: { id?: string; body: Record<string, unknown>; remove?: boolean }) =>
      a.remove ? api.delete<unknown>(`/property-interests/${a.id}`) : a.id ? api.patch<Interest>(`/property-interests/${a.id}`, a.body) : api.post<Interest>("/property-interests", a.body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["property-interests"] });
      qc.invalidateQueries({ queryKey: ["buy-boxes", "property"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
}

/** Asks why the buyer passed on this property. */
export function PassDialog({ open, onOpenChange, onSave, loading }: { open: boolean; onOpenChange: (o: boolean) => void; onSave: (reason: string, notes: string) => void; loading?: boolean }) {
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  useEffect(() => {
    if (open) {
      setReason("");
      setNotes("");
    }
  }, [open]);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Why did the buyer pass?"
      description="This closes only this property for the buyer. They stay open for other properties."
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" disabled={!reason} loading={loading} onClick={() => onSave(reason, notes.trim())}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Reason" required>
          <Select value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Choose a reason" options={Object.entries(PASS_REASON_LABELS).map(([value, label]) => ({ value, label }))} />
        </Field>
        <Field label="Notes">
          <Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What they said" />
        </Field>
      </div>
    </Dialog>
  );
}

/** Status picker for one buyer on one property; choosing "Passed" asks for the reason. */
export function InterestStatus({ interest, create }: { interest?: { id: string; status: string } | null; create?: Record<string, unknown> }) {
  const { can } = useAuth();
  const save = useInterestMutation();
  const [passing, setPassing] = useState(false);
  const apply = (body: Record<string, unknown>, done?: () => void) =>
    save.mutate(interest ? { id: interest.id, body } : { body: { ...create, ...body } }, { onSuccess: () => { toast.success("Buyer interest saved"); done?.(); } });
  if (!can("buybox", "edit")) return interest ? <Badge tone={INTEREST_TONES[interest.status]}>{INTEREST_LABELS[interest.status]}</Badge> : null;
  return (
    <>
      <select
        aria-label="Buyer interest"
        value={interest?.status ?? ""}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => (e.target.value === "passed" ? setPassing(true) : e.target.value && apply({ status: e.target.value }))}
        className="h-7 rounded-md border border-line-strong bg-surface px-1.5 text-xs text-ink"
      >
        {!interest && <option value="">Track…</option>}
        {INTEREST_STATUSES.map((s) => (
          <option key={s} value={s}>{INTEREST_LABELS[s]}</option>
        ))}
      </select>
      <PassDialog open={passing} onOpenChange={setPassing} loading={save.isPending} onSave={(reason, notes) => apply({ status: "passed", pass_reason: reason, pass_notes: notes || null }, () => setPassing(false))} />
    </>
  );
}

function PassNote({ i }: { i: Interest }) {
  if (i.status !== "passed" || !i.pass_reason) return null;
  return (
    <p className="text-xs text-negative">
      {PASS_REASON_LABELS[i.pass_reason]}
      {i.pass_notes ? `: ${i.pass_notes}` : ""}
    </p>
  );
}

/** Every buyer tracked on a property, with their status. Property page "Buyers" tab. */
export function PropertyBuyersTab({ propertyId }: { propertyId: string }) {
  const { can } = useAuth();
  const { data = [], isLoading } = useInterests({ property_id: propertyId });
  const save = useInterestMutation();
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<"person" | "organization">("person");
  const [buyer, setBuyer] = useState<string | null>(null);
  const [calling, setCalling] = useState(false);
  const callable = data.filter((i) => i.person_id && i.status !== "passed").map((i) => i.person_id!);
  const counts = INTEREST_STATUSES.map((s) => [s, data.filter((i) => i.status === s).length] as const).filter(([, n]) => n > 0);

  const add = () =>
    save.mutate(
      { body: { property_id: propertyId, [kind === "person" ? "person_id" : "organization_id"]: buyer, status: "contacted" } },
      { onSuccess: () => { setAdding(false); setBuyer(null); toast.success("Buyer added"); } },
    );

  return (
    <Card>
      <CardHeader
        title="Buyers"
        description={counts.length ? counts.map(([s, n]) => `${n} ${INTEREST_LABELS[s].toLowerCase()}`).join(" · ") : "Buyers you have offered this property to, and where each one stands."}
        actions={
          <div className="flex gap-2">
            {can("outreach", "create") && callable.length > 0 && (
              <Button size="sm" onClick={() => setCalling(true)}>Assign calls ({callable.length})</Button>
            )}
            {can("buybox", "edit") && (
              <Button size="sm" onClick={() => setAdding(true)}>
                <Plus className="size-3.5" /> Add buyer
              </Button>
            )}
          </div>
        }
      />
      <CardBody className="text-sm">
        {isLoading ? (
          <p className="text-ink-3">Loading…</p>
        ) : data.length === 0 ? (
          <p className="text-ink-3">No buyers tracked yet. Add one here, or pick a status on a matching buyer.</p>
        ) : (
          <ul className="divide-y divide-line">
            {data.map((i) => (
              <li key={i.id} className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  {i.buyer_href ? <Link href={i.buyer_href} className="font-medium text-ink hover:text-accent">{i.buyer_label}</Link> : <span className="font-medium">{i.buyer_label}</span>}
                  <p className="text-xs text-ink-3">Since {formatDate(i.status_changed_at)}</p>
                  <PassNote i={i} />
                </div>
                <div className="flex items-center gap-1">
                  <InterestStatus interest={i} />
                  {can("buybox", "edit") && (
                    <Button size="icon" variant="ghost" aria-label="Remove" onClick={() => save.mutate({ id: i.id, body: {}, remove: true })}>
                      <Trash2 className="size-3.5" />
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
      <AssignCallsDialog open={calling} onOpenChange={setCalling} personIds={callable} propertyId={propertyId} />
      <Dialog
        open={adding}
        onOpenChange={setAdding}
        title="Add a buyer"
        footer={
          <>
            <Button onClick={() => setAdding(false)}>Cancel</Button>
            <Button variant="primary" disabled={!buyer} loading={save.isPending} onClick={add}>Add</Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Buyer is a">
            <Select value={kind} onChange={(e) => { setKind(e.target.value as "person"); setBuyer(null); }} options={[{ value: "person", label: "Person" }, { value: "organization", label: "Company" }]} />
          </Field>
          <Field label={kind === "person" ? "Person" : "Company"}>
            {kind === "person" ? <PersonPicker value={buyer} onChange={setBuyer} /> : <OrganizationPicker value={buyer} onChange={setBuyer} />}
          </Field>
        </div>
      </Dialog>
    </Card>
  );
}

/** Properties a buyer has been offered, on the person or company page. */
export function BuyerPropertiesCard({ personId, organizationId }: { personId?: string; organizationId?: string }) {
  const { can } = useAuth();
  const { data = [] } = useInterests({ person_id: personId, organization_id: organizationId }, can("buybox"));
  if (!can("buybox") || data.length === 0) return null;
  return (
    <Card>
      <CardHeader title="Properties offered" description="A pass closes only that property, not the buyer." />
      <CardBody className="text-sm">
        <ul className="divide-y divide-line">
          {data.map((i) => (
            <li key={i.id} className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
              <div className="min-w-0">
                <Link href={`/properties/${i.property_id}`} className="font-medium text-ink hover:text-accent">{i.property_label}</Link>
                {i.property_place && <p className="text-xs text-ink-3">{i.property_place}</p>}
                <PassNote i={i} />
              </div>
              <InterestStatus interest={i} />
            </li>
          ))}
        </ul>
      </CardBody>
    </Card>
  );
}
