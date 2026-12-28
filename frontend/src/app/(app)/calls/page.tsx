"use client";

import { Phone, Plus } from "lucide-react";
import Link from "next/link";
import { Suspense, useState } from "react";
import { toast } from "sonner";

import { UserPicker } from "@/components/data/entity-picker";
import { EmptyState } from "@/components/data/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/misc";
import { PageSkeleton } from "@/components/layout/page-skeleton";
import { useUrlState } from "@/hooks/use-url-state";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn, formatDateTime } from "@/lib/utils";

import { AssignCallsDialog, EmailTouchDialog, fromLocalInput, LogCallDialog, toLocalInput, useCallMutation, useCalls, type Call } from "@/features/outreach/calls";

const BUCKET_TONES = ["red", "red", "amber", "neutral", "neutral"] as const;

function Reschedule({ call, onOpenChange }: { call: Call | null; onOpenChange: (o: boolean) => void }) {
  const { can } = useAuth();
  const [due, setDue] = useState("");
  const [caller, setCaller] = useState<string | null>(null);
  const save = useCallMutation((b: Record<string, unknown>) => api.patch(`/calls/${call!.id}`, b));
  const [prev, setPrev] = useState<string | null>(null);
  if (call && prev !== call.id) {
    setPrev(call.id);
    setDue(toLocalInput(new Date(call.due_at)));
    setCaller(call.caller_id);
  }
  return (
    <Dialog
      open={!!call}
      onOpenChange={onOpenChange}
      title="Change call"
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Close</Button>
          <Button
            variant="ghost"
            onClick={() => save.mutate({ status: "cancelled" }, { onSuccess: () => { toast.success("Call cancelled"); onOpenChange(false); } })}
          >
            Cancel call
          </Button>
          <Button
            variant="primary"
            loading={save.isPending}
            onClick={() => save.mutate({ due_at: fromLocalInput(due), ...(can("outreach", "approve") ? { caller_id: caller } : {}) }, { onSuccess: () => { toast.success("Call updated"); onOpenChange(false); } })}
          >
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Call on">
          <Input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
        </Field>
        {can("outreach", "approve") && (
          <Field label="Caller">
            <UserPicker value={caller} onChange={setCaller} />
          </Field>
        )}
      </div>
    </Dialog>
  );
}

function CallsView() {
  const { can } = useAuth();
  const url = useUrlState();
  const manager = can("outreach", "approve");
  const scope = (manager && url.get("scope")) || "mine";
  const callerFilter = url.get("caller_id") ?? undefined;
  const { data, isLoading } = useCalls({ scope, caller_id: scope === "all" ? callerFilter : undefined });
  const [assigning, setAssigning] = useState(false);
  const [logging, setLogging] = useState<Call | null>(null);
  const [changing, setChanging] = useState<Call | null>(null);
  const resume = useCallMutation((id: string) => api.patch(`/calls/${id}`, { resume: true }));
  const [emailing, setEmailing] = useState<Call | null>(null);
  const items = data?.items ?? [];
  const c = data?.counts;
  const SCOPES = [{ value: "mine", label: "My calls" }, ...(manager ? [{ value: "all", label: "Everyone" }, { value: "unassigned", label: "Unassigned" }] : [])];

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[34px] font-semibold leading-tight tracking-tight text-ink">Calls</h1>
          <p className="mt-1 text-[15px] text-ink-2">Who calls which buyer, about which listing, and when. Overdue callbacks are always first.</p>
        </div>
        {can("outreach", "create") && (
          <Button variant="primary" onClick={() => setAssigning(true)}>
            <Plus className="size-4" /> Assign calls
          </Button>
        )}
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-4">
        <nav className="flex gap-5 border-b border-line" aria-label="Whose calls">
          {SCOPES.map((s) => (
            <button
              key={s.value}
              onClick={() => url.set({ scope: s.value === "mine" ? null : s.value, caller_id: null })}
              className={cn("-mb-px border-b-2 pb-2 text-[15px] font-medium", scope === s.value ? "border-accent text-accent" : "border-transparent text-ink-2 hover:text-ink")}
            >
              {s.label}
            </button>
          ))}
        </nav>
        {scope === "all" && (
          <div className="w-60">
            <UserPicker value={callerFilter ?? null} onChange={(id) => url.set({ caller_id: id })} placeholder="Any caller" />
          </div>
        )}
      </div>

      {c && (
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[["Overdue callbacks", c.overdue_callbacks, "text-negative"], ["Overdue calls", c.overdue, "text-negative"], ["Due today", c.today, "text-ink"], ["Upcoming", c.upcoming, "text-ink"]].map(([label, n, tone]) => (
            <div key={label as string} className="rounded-lg border border-line bg-surface px-4 py-3">
              <p className="text-xs text-ink-3">{label}</p>
              <p className={cn("text-2xl font-semibold tabular", Number(n) > 0 ? tone : "text-ink-3")}>{n}</p>
            </div>
          ))}
        </div>
      )}

      {isLoading ? (
        <Skeleton className="mt-4 h-48" />
      ) : items.length === 0 ? (
        <EmptyState icon={<Phone />} title="No calls in the queue" description="Assign calls to buyers, or book a callback when you log a call." />
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead>
              <tr className="border-b border-line text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                <th className="py-3 pr-4">When</th>
                <th className="px-4 py-3">Buyer</th>
                <th className="px-4 py-3">Listing</th>
                <th className="px-4 py-3">Caller</th>
                <th className="py-3 pl-4 text-right"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {items.map((r) => (
                <tr key={r.id} className={cn("align-top", r.overdue && "bg-red-50/40")}>
                  <td className="py-3 pr-4">
                    <Badge tone={BUCKET_TONES[r.bucket]}>{r.bucket_label}</Badge>
                    <p className="mt-1 text-xs text-ink-2">{formatDateTime(r.due_at)}</p>
                    {r.kind === "callback" && <p className="text-xs text-ink-3">Callback</p>}
                    {r.kind === "email" && <p className="text-xs font-medium text-ink-2">Email: {r.template_label ?? "follow-up"}</p>}
                    {r.cadence_day != null && <p className="text-xs text-ink-3">30 day follow-up, day {r.cadence_day}</p>}
                  </td>
                  <td className="px-4 py-3">
                    <Link href={`/people/${r.person_id}`} className="font-medium text-ink hover:text-accent">{r.person_name}</Link>
                    {r.phone && <a href={`tel:${r.phone}`} className="block text-xs text-accent hover:underline">{r.phone}</a>}
                    {r.paused_reasons.length > 0 && (
                      <ul className="mt-1 space-y-0.5 text-xs text-amber-700">
                        {r.paused_reasons.map((w) => <li key={w}>Paused: {w}</li>)}
                      </ul>
                    )}
                    {r.notes && <p className="mt-1 max-w-xs text-xs text-ink-3">{r.notes}</p>}
                  </td>
                  <td className="px-4 py-3">
                    {r.property_id ? <Link href={`/properties/${r.property_id}`} className="text-ink-2 hover:text-accent">{r.property_label}</Link> : <span className="text-ink-3">General</span>}
                  </td>
                  <td className="px-4 py-3 text-ink-2">{r.caller_name ?? <span className="text-amber-600">Unassigned</span>}</td>
                  <td className="py-3 pl-4">
                    <div className="flex justify-end gap-2">
                      {can("outreach", "create") && r.kind === "email" && (
                        <Button size="sm" variant="primary" disabled={r.paused_reasons.length > 0} onClick={() => setEmailing(r)}>
                          Write email
                        </Button>
                      )}
                      {can("outreach", "create") && r.kind !== "email" && (
                        <Button size="sm" variant="primary" disabled={r.paused_reasons.length > 0} onClick={() => setLogging(r)}>
                          Log call
                        </Button>
                      )}
                      {can("outreach", "edit") && r.paused_reasons.some((w) => /^(Replied|Wrong number)/.test(w)) && (
                        <Button size="sm" title="Checked the reply or number: carry on with this touch" loading={resume.isPending && resume.variables === r.id} onClick={() => resume.mutate(r.id)}>
                          Resume
                        </Button>
                      )}
                      {can("outreach", "edit") && <Button size="sm" onClick={() => setChanging(r)}>Change</Button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <AssignCallsDialog open={assigning} onOpenChange={setAssigning} />
      <LogCallDialog call={logging} onOpenChange={(o) => !o && setLogging(null)} />
      <EmailTouchDialog call={emailing} onOpenChange={(o) => !o && setEmailing(null)} />
      <Reschedule call={changing} onOpenChange={(o) => !o && setChanging(null)} />
    </>
  );
}

export default function CallsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <CallsView />
    </Suspense>
  );
}
