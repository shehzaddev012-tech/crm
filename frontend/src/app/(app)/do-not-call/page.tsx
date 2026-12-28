"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ShieldOff } from "lucide-react";
import Link from "next/link";
import { Suspense, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { PageSkeleton } from "@/components/layout/page-skeleton";
import { api, errorMessage, type Page } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useDebounce } from "@/hooks/use-debounce";
import { cn, formatDate } from "@/lib/utils";

interface Rec {
  id: string; channel: string; value: string; person_id: string | null; suppression_reason: string | null;
  suppressed_at: string | null; suppressed_until: string | null; consent_state: string; opted_out_at: string | null;
}
interface DncPerson { id: string; full_name: string; do_not_call_at: string | null; city: string | null }

const CHANNELS = [{ value: "phone", label: "Phone (calls)" }, { value: "sms", label: "Text messages" }, { value: "email", label: "Email" }];

function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ["dnc"] });
    qc.invalidateQueries({ queryKey: ["calls"] });
    qc.invalidateQueries({ queryKey: ["people"] });
  };
}

/** Evidence dialog for reversing a block (needs compliance approval). */
function LiftDialog({ title, open, onOpenChange, onConfirm, loading }: { title: string; open: boolean; onOpenChange: (o: boolean) => void; onConfirm: (evidence: string) => void; loading?: boolean }) {
  const [evidence, setEvidence] = useState("");
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => { onOpenChange(o); if (!o) setEvidence(""); }}
      title={title}
      description="Only lift a block when the person has clearly agreed to be contacted again. This is recorded."
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" disabled={evidence.trim().length < 10} loading={loading} onClick={() => onConfirm(evidence.trim())}>Lift block</Button>
        </>
      }
    >
      <Field label="Evidence of new consent" required hint="At least 10 characters: who agreed, when and how.">
        <Textarea rows={3} value={evidence} onChange={(e) => setEvidence(e.target.value)} />
      </Field>
    </Dialog>
  );
}

function DoNotCallView() {
  const { can } = useAuth();
  const invalidate = useInvalidate();
  const approver = can("compliance", "approve");
  const canAdd = can("compliance", "edit") || can("outreach", "create");

  const [q, setQ] = useState("");
  const search = useDebounce(q.trim(), 300); // query once typing pauses, not on every key
  const records = useQuery({
    queryKey: ["dnc", "records", search],
    queryFn: () => api.get<Page<Rec>>("/compliance/records", { suppressed: "suppressed", q: search || undefined, page_size: 200, sort: "-updated_at" }),
    placeholderData: keepPreviousData,
  });
  const people = useQuery({
    queryKey: ["dnc", "people"],
    queryFn: () => api.get<Page<DncPerson>>("/people", { do_not_call: true, page_size: 200 }),
  });

  // add
  const [channel, setChannel] = useState("phone");
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const add = useMutation({
    mutationFn: () => api.post("/compliance/opt-out", { channel, value: value.trim(), source: reason.trim() || "Added on the do-not-call screen" }),
    onSuccess: () => { toast.success("Blocked"); setValue(""); setReason(""); invalidate(); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  // check
  const [checkVal, setCheckVal] = useState("");
  const [checkCh, setCheckCh] = useState("phone");
  const check = useMutation({
    mutationFn: () => api.post<{ allowed: boolean; reasons: string[] }>("/compliance/check", { channel: checkCh, value: checkVal.trim() }),
    onError: (e) => toast.error(errorMessage(e)),
  });

  // lift
  const [liftRec, setLiftRec] = useState<Rec | null>(null);
  const [liftPerson, setLiftPerson] = useState<DncPerson | null>(null);
  const lift = useMutation({
    mutationFn: (evidence: string) =>
      liftRec
        ? api.post("/compliance/consent", { channel: liftRec.channel, value: liftRec.value, person_id: liftRec.person_id, state: "granted", source: "Do-not-call screen", evidence, lift_suppression: true })
        : api.post(`/people/${liftPerson!.id}/do-not-call`, { on: false, evidence }),
    onSuccess: () => { toast.success("Block lifted"); setLiftRec(null); setLiftPerson(null); invalidate(); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const recs = records.data?.items ?? [];
  const dncPeople = people.data?.items ?? [];

  return (
    <>
      <h1 className="text-[34px] font-semibold leading-tight tracking-tight text-ink">Do not call</h1>
      <p className="mt-1 text-[15px] text-ink-2">
        Blocked numbers and emails, and people who asked not to be called. They stay out of call queues, can&apos;t be logged as called, and are left out of exports.
      </p>

      <div className="mt-6 grid gap-5 lg:grid-cols-2">
        {canAdd && (
          <Card>
            <CardHeader title="Block a number or email" />
            <CardBody className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-[160px_1fr]">
                <Select value={channel} onChange={(e) => setChannel(e.target.value)} options={CHANNELS} />
                <Input value={value} onChange={(e) => setValue(e.target.value)} placeholder={channel === "email" ? "name@example.com" : "(214) 555-0100"} />
              </div>
              <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why (for example: asked on the phone, Dec 22)" />
              <p className="text-xs text-ink-3">Blocking a number also blocks the person&apos;s other numbers and emails when they are linked to a contact.</p>
              <Button variant="primary" disabled={value.trim().length < 3} loading={add.isPending} onClick={() => add.mutate()}>Block</Button>
            </CardBody>
          </Card>
        )}
        <Card>
          <CardHeader title="Check before you call" />
          <CardBody className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-[160px_1fr]">
              <Select value={checkCh} onChange={(e) => { setCheckCh(e.target.value); check.reset(); }} options={CHANNELS} />
              <Input value={checkVal} onChange={(e) => { setCheckVal(e.target.value); check.reset(); }} placeholder="Number or email" />
            </div>
            <Button disabled={checkVal.trim().length < 3} loading={check.isPending} onClick={() => check.mutate()}>Check</Button>
            {check.data && (
              check.data.allowed ? (
                <p className="text-sm font-medium text-green-700">OK to contact.</p>
              ) : (
                <div className="text-sm">
                  <p className="font-medium text-negative">Don&apos;t contact:</p>
                  <ul className="list-disc pl-5 text-ink-2">{check.data.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
                </div>
              )
            )}
          </CardBody>
        </Card>
      </div>

      <Card className="mt-5">
        <CardHeader title={`People who asked not to be called (${dncPeople.length})`} />
        <CardBody className="text-sm">
          {dncPeople.length === 0 ? (
            <p className="text-ink-3">Nobody yet. Logging a call as &quot;Do not call&quot; adds the person here.</p>
          ) : (
            <ul className="divide-y divide-line">
              {dncPeople.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div>
                    <Link href={`/people/${p.id}`} className="font-medium text-ink hover:text-accent">{p.full_name}</Link>
                    <p className="text-xs text-ink-3">Since {p.do_not_call_at ? formatDate(p.do_not_call_at) : "—"}{p.city ? ` · ${p.city}` : ""}</p>
                  </div>
                  {approver && <Button size="sm" variant="ghost" onClick={() => setLiftPerson(p)}>Lift</Button>}
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>

      <Card className="mt-5">
        <CardHeader
          title={`Blocked numbers and emails (${records.data?.total ?? 0})`}
          actions={<Input className="w-56" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" />}
        />
        <div className="overflow-x-auto">
          <table className={cn("w-full min-w-[700px] text-left text-sm transition-opacity", records.isFetching && "opacity-60")}>
            <thead>
              <tr className="border-b border-line text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                <th className="px-4 py-2">Number / email</th><th className="px-4 py-2">Reason</th><th className="px-4 py-2">Since</th><th className="px-4 py-2">Until</th><th className="px-4 py-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {recs.length === 0 ? (
                <tr><td colSpan={5} className="px-4 py-6 text-center text-ink-3"><ShieldOff className="mx-auto mb-1 size-5" />Nothing blocked.</td></tr>
              ) : (
                recs.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2.5">
                      <span className="font-medium text-ink">{r.value}</span> <Badge tone="neutral">{r.channel}</Badge>
                      {r.person_id && <Link href={`/people/${r.person_id}`} className="ml-2 text-xs text-accent hover:underline">person</Link>}
                    </td>
                    <td className="px-4 py-2.5 text-ink-2">{r.consent_state === "revoked" ? "Opted out" : r.suppression_reason}</td>
                    <td className="px-4 py-2.5 text-ink-2">{r.suppressed_at ? formatDate(r.suppressed_at) : r.opted_out_at ? formatDate(r.opted_out_at) : "—"}</td>
                    <td className="px-4 py-2.5 text-ink-2">{r.suppressed_until ? formatDate(r.suppressed_until) : "No end date"}</td>
                    <td className="px-4 py-2.5 text-right">{approver && <Button size="sm" variant="ghost" onClick={() => setLiftRec(r)}>Lift</Button>}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <LiftDialog
        title={liftRec ? `Lift the block on ${liftRec.value}?` : `Clear do-not-call for ${liftPerson?.full_name ?? ""}?`}
        open={!!liftRec || !!liftPerson}
        onOpenChange={(o) => { if (!o) { setLiftRec(null); setLiftPerson(null); } }}
        onConfirm={(ev) => lift.mutate(ev)}
        loading={lift.isPending}
      />
    </>
  );
}

export default function DoNotCallPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <DoNotCallView />
    </Suspense>
  );
}
