"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Mail, Pencil, Phone, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/misc";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatCurrency, formatDate } from "@/lib/utils";

interface RentMonth {
  month: string;
  rent: number | null;
  note?: string | null;
}

interface DealFacts {
  commissions: { id: string; title: string; gross: number; status: string; side: string | null; expected_close_on: string | null; agent: string | null }[];
  tenancy: {
    tenant_name: string | null;
    contact_name: string | null;
    contact_email: string | null;
    contact_phone: string | null;
    rent_roll: RentMonth[];
  };
}

/** The six most recent months, oldest first, as YYYY-MM. */
function lastSixMonths(): string[] {
  const now = new Date();
  return Array.from({ length: 6 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (5 - i), 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  });
}

const monthLabel = (m: string) => formatDate(`${m}-01`, "MMM yyyy");

export function useDealFacts(id: string) {
  return useQuery({ queryKey: ["deal-facts", id], queryFn: () => api.get<DealFacts>(`/opportunities/${id}/deal-facts`) });
}

function TenancyDialog({ id, open, onOpenChange, facts }: { id: string; open: boolean; onOpenChange: (o: boolean) => void; facts: DealFacts["tenancy"] }) {
  const qc = useQueryClient();
  const months = lastSixMonths();
  const [f, setF] = useState({
    tenant_name: facts.tenant_name ?? "",
    contact_name: facts.contact_name ?? "",
    contact_email: facts.contact_email ?? "",
    contact_phone: facts.contact_phone ?? "",
  });
  const [rents, setRents] = useState<Record<string, string>>(() =>
    Object.fromEntries(months.map((m) => [m, String(facts.rent_roll.find((r) => r.month === m)?.rent ?? "")])),
  );
  const save = useMutation({
    mutationFn: () =>
      api.put<DealFacts>(`/opportunities/${id}/tenancy`, {
        ...Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.trim() || null])),
        rent_roll: months.map((m) => ({ month: m, rent: rents[m] === "" || rents[m] === undefined ? null : Number(rents[m]) })),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["deal-facts", id] });
      toast.success("Tenant details saved");
      onOpenChange(false);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Tenant and rent roll"
      description="Keep the tenant contact and the last six months of rent with the deal."
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" type="submit" form="tenancy-form" loading={save.isPending}>
            Save
          </Button>
        </>
      }
    >
      <form id="tenancy-form" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <Field label="Tenant">
          <Input value={f.tenant_name} onChange={(e) => setF({ ...f, tenant_name: e.target.value })} />
        </Field>
        <Field label="Contact name">
          <Input value={f.contact_name} onChange={(e) => setF({ ...f, contact_name: e.target.value })} />
        </Field>
        <Field label="Email">
          <Input type="email" value={f.contact_email} onChange={(e) => setF({ ...f, contact_email: e.target.value })} />
        </Field>
        <Field label="Phone">
          <Input value={f.contact_phone} onChange={(e) => setF({ ...f, contact_phone: e.target.value })} />
        </Field>
        <div className="sm:col-span-2">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-ink-3">Monthly rent</p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {months.map((m) => (
              <Field key={m} label={monthLabel(m)}>
                <Input type="number" min="0" step="0.01" value={rents[m] ?? ""} onChange={(e) => setRents({ ...rents, [m]: e.target.value })} />
              </Field>
            ))}
          </div>
        </div>
      </form>
    </Dialog>
  );
}


const SIDES = [
  { value: "buyer", label: "Buyer side" },
  { value: "listing", label: "Listing side" },
  { value: "tenant", label: "Tenant side" },
  { value: "landlord", label: "Landlord side" },
  { value: "dual", label: "Both sides" },
];

export function CommissionDialog({ id, open, onOpenChange }: { id: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const [gross, setGross] = useState("");
  const [side, setSide] = useState("buyer");
  const [expected, setExpected] = useState("");
  const save = useMutation({
    mutationFn: async () => {
      const opp = await api.get<{ title: string; property_id: string | null; owner_id: string | null }>(`/opportunities/${id}`);
      return api.post("/commissions", {
        title: opp.title,
        agent_id: opp.owner_id ?? user?.id,
        property_id: opp.property_id,
        side,
        gross: Number(gross),
        expected_close_on: expected || null,
        participants: [],
        deductions: [],
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["deal-facts", id] });
      toast.success("Commission recorded");
      onOpenChange(false);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Add commission"
      description="Record the commission for this deal. It shows here under Deal facts."
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" type="submit" form="commission-form" loading={save.isPending} disabled={!(Number(gross) > 0)}>
            Save
          </Button>
        </>
      }
    >
      <form id="commission-form" onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="grid gap-3 sm:grid-cols-2">
        <Field label="Commission ($)" required><Input type="number" min="0" step="0.01" value={gross} onChange={(e) => setGross(e.target.value)} /></Field>
        <Field label="Side"><Select value={side} onChange={(e) => setSide(e.target.value)} options={SIDES} /></Field>
        <Field label="Expected close" className="sm:col-span-2"><Input type="date" value={expected} onChange={(e) => setExpected(e.target.value)} /></Field>
      </form>
    </Dialog>
  );
}

/** Commission and tenancy for one deal: the facts a team member looks for first. */
export function DealFactsCard({ opportunityId, editable, parts = ["commission", "tenancy"] }: { opportunityId: string; editable: boolean; parts?: ("commission" | "tenancy")[] }) {
  const { can } = useAuth();
  const { data, isLoading } = useDealFacts(opportunityId);
  const [editing, setEditing] = useState(false);
  const [addingCommission, setAddingCommission] = useState(false);

  if (isLoading || !data) return <Skeleton className="h-48 w-full" />;
  const t = data.tenancy;
  const months = lastSixMonths();
  const rentFor = (m: string) => t.rent_roll.find((r) => r.month === m)?.rent ?? null;
  const paid = months.map(rentFor).filter((r): r is number => r != null);
  const hasTenant = t.tenant_name || t.contact_name || t.contact_email || t.contact_phone;

  return (
    <Card>
      <CardHeader
        title={parts.includes("commission") ? "Deal facts" : "Tenant and rent roll"}
        actions={editable && <Button size="sm" variant="ghost" onClick={() => setEditing(true)}><Pencil /> Tenant &amp; rent</Button>}
      />
      <CardBody className="space-y-6">
        {parts.includes("commission") && can("commissions") && (
          <section>
            <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-ink-3">Commission</h4>
            {data.commissions.length === 0 ? (
              <p className="text-sm text-ink-3">
                No commission recorded yet.{" "}
                {editable && <button type="button" onClick={() => setAddingCommission(true)} className="font-medium text-accent hover:underline">Add commission</button>}
              </p>
            ) : (
              <ul className="divide-y divide-line border-y border-line">
                {data.commissions.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                    <div className="min-w-0">
                      <span className="font-medium text-ink">{c.title}</span>
                      <p className="text-xs text-ink-3">
                        {[c.agent, c.side ? `${c.side} side` : null, c.expected_close_on ? `expected ${formatDate(c.expected_close_on)}` : null].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <StatusBadge status={c.status} />
                      <span className="font-display text-lg tabular">{formatCurrency(c.gross)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {parts.includes("tenancy") && (
          <>
        <section>
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-ink-3">Tenant contact</h4>
          {hasTenant ? (
            <div className="text-sm">
              <p className="font-medium text-ink">{t.tenant_name ?? "Tenant"}</p>
              <p className="text-ink-2">{t.contact_name}</p>
              <div className="mt-1 flex flex-wrap gap-4 text-xs text-ink-3">
                {t.contact_email && (
                  <a href={`mailto:${t.contact_email}`} className="inline-flex items-center gap-1 hover:text-accent">
                    <Mail className="size-3.5" /> {t.contact_email}
                  </a>
                )}
                {t.contact_phone && (
                  <a href={`tel:${t.contact_phone}`} className="inline-flex items-center gap-1 hover:text-accent">
                    <Phone className="size-3.5" /> {t.contact_phone}
                  </a>
                )}
              </div>
            </div>
          ) : (
            <p className="text-sm text-ink-3">No tenant contact yet.</p>
          )}
        </section>

        <section>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-ink-3">Rent roll coverage</h4>
            <span
              className={
                paid.length === months.length
                  ? "rounded-md bg-positive-soft px-2 py-0.5 text-xs font-medium text-positive"
                  : "rounded-md bg-caution-soft px-2 py-0.5 text-xs font-medium text-caution"
              }
            >
              {paid.length === months.length ? "Complete" : paid.length === 0 ? "Nothing received" : "Partial delivery"}
            </span>
          </div>
          <p className="mb-3 text-sm text-ink-2">
            <span className="font-semibold text-ink">{paid.length}</span> of {months.length} months received
            {paid.length > 0 && <> · average {formatCurrency(paid.reduce((x, y) => x + y, 0) / paid.length)} a month</>}
          </p>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {months.map((m) => {
              const rent = rentFor(m);
              const got = rent != null;
              return (
                <div key={m} className={got ? "rounded-md bg-positive-soft px-2.5 py-2" : "rounded-md bg-caution-soft px-2.5 py-2"}>
                  <p className="text-xs font-medium text-ink">{monthLabel(m)}</p>
                  <p className={got ? "text-xs font-medium text-positive" : "text-xs text-caution"}>{got ? "Received" : "Missing"}</p>
                  {got && <p className="mt-0.5 text-2xs tabular text-ink-2">{formatCurrency(rent)}</p>}
                </div>
              );
            })}
          </div>
        </section>
          </>
        )}
      </CardBody>
      {addingCommission && <CommissionDialog id={opportunityId} open={addingCommission} onOpenChange={setAddingCommission} />}
      {editing && <TenancyDialog id={opportunityId} open={editing} onOpenChange={setEditing} facts={t} />}
    </Card>
  );
}
