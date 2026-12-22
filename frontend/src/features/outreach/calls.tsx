"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { PropertyPicker, UserPicker } from "@/components/data/entity-picker";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/misc";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";

import { PersonPicker } from "@/features/contacts/pickers";
import { INTEREST_LABELS, PASS_REASON_LABELS } from "@/features/buybox/interests";
import { DISPOSITION_LABELS } from "./api";

export interface Call {
  id: string;
  caller_id: string | null;
  caller_name: string | null;
  person_id: string;
  person_name: string | null;
  phone: string | null;
  property_id: string | null;
  property_label: string | null;
  kind: "call" | "callback" | "email";
  cadence_id: string | null;
  cadence_step: number | null;
  cadence_day: number | null;
  template: string | null;
  template_label: string | null;
  status: string;
  due_at: string;
  notes: string | null;
  bucket: number;
  bucket_label: string;
  overdue: boolean;
  blocked_reasons: string[];
  paused_reasons: string[];
}
export interface CallList {
  items: Call[];
  counts: { overdue_callbacks: number; overdue: number; today: number; upcoming: number };
}

export function useCalls(params: Record<string, string | undefined>) {
  return useQuery({ queryKey: ["calls", params], queryFn: () => api.get<CallList>("/calls", params) });
}

export function useCallMutation<B>(fn: (b: B) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["calls"] });
      qc.invalidateQueries({ queryKey: ["interactions"] });
      qc.invalidateQueries({ queryKey: ["property-interests"] });
      qc.invalidateQueries({ queryKey: ["buy-boxes", "property"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
}

/** `datetime-local` value <-> ISO. */
export const toLocalInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
export const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : null);
const tomorrowNine = () => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  return toLocalInput(d);
};

/** Assign calls: one caller, one or more buyers, optionally one listing, a date. */
export function AssignCallsDialog({
  open, onOpenChange, personIds = [], propertyId,
}: { open: boolean; onOpenChange: (o: boolean) => void; personIds?: string[]; propertyId?: string }) {
  const { user, can } = useAuth();
  const [caller, setCaller] = useState<string | null>(null);
  const [people, setPeople] = useState<string[]>([]);
  const [picking, setPicking] = useState<string | null>(null);
  const [property, setProperty] = useState<string | null>(null);
  const [due, setDue] = useState("");
  const [notes, setNotes] = useState("");
  const [cadence, setCadence] = useState(true);
  const save = useCallMutation((b: Record<string, unknown>) => api.post<{ created: number; skipped: number; do_not_call: number }>("/calls", b));
  const ids = personIds.join(",");

  useEffect(() => {
    if (!open) return;
    setCaller(user?.id ?? null);
    setPeople(ids ? ids.split(",") : []);
    setProperty(propertyId ?? null);
    setDue(tomorrowNine());
    setNotes("");
    setCadence(true);
  }, [open, user?.id, ids, propertyId]);

  const submit = () =>
    save.mutate(
      { caller_id: caller, person_ids: people, property_id: property, due_at: fromLocalInput(due), notes: notes.trim() || null, cadence },
      {
        onSuccess: (r) => {
          const { created, skipped, do_not_call } = r as { created: number; skipped: number; do_not_call: number };
          const queued = skipped - do_not_call;
          toast.success(
            `${created} call${created === 1 ? "" : "s"} assigned` + (queued ? `, ${queued} already in the queue` : "") + (do_not_call ? `, ${do_not_call} skipped (do not call)` : ""),
          );
          onOpenChange(false);
        },
      },
    );

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Assign calls"
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" disabled={!people.length || !due} loading={save.isPending} onClick={submit}>
            Assign {people.length > 1 ? `${people.length} calls` : "call"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Caller" hint={can("outreach", "approve") ? undefined : "You can assign calls to yourself."}>
          {can("outreach", "approve") ? <UserPicker value={caller} onChange={setCaller} /> : <Input value={user?.full_name ?? ""} disabled />}
        </Field>
        <Field label={personIds.length ? `Buyers (${people.length})` : "Buyers"}>
          <div className="space-y-2">
            {!personIds.length && (
              <PersonPicker
                value={picking}
                placeholder="Add a buyer"
                onChange={(id) => {
                  if (id && !people.includes(id)) setPeople((p) => [...p, id]);
                  setPicking(null);
                }}
              />
            )}
            {!personIds.length && people.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {people.map((id, n) => (
                  <span key={id} className="inline-flex items-center gap-1 rounded bg-subtle px-2 py-0.5 text-xs text-ink-2">
                    Buyer {n + 1}
                    <button aria-label="Remove" onClick={() => setPeople((p) => p.filter((x) => x !== id))}>
                      <X className="size-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        </Field>
        <Field label="Listing (what the call is about)">
          <PropertyPicker value={property} onChange={setProperty} />
        </Field>
        <Field label="Call on" required>
          <Input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
        </Field>
        <Field label="Notes for the caller">
          <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <Field label="Follow-up" hint="Books each next touch from the result: days 0, 3 or 4, 10, 15, 24 and 30. At most three calls and two emails, one touch a day. A conversation, pass, wrong number or do not call ends it.">
          <Checkbox checked={cadence} onChange={setCadence} label="Follow up for 30 days" />
        </Field>
      </div>
    </Dialog>
  );
}

export const CALL_OUTCOMES = ["connected", "voicemail", "no_answer", "callback", "not_interested", "wrong_number", "gatekeeper", "information_requested", "offer_requested", "do_not_call"] as const;

/** Log what happened on a call; a callback date books the next call in the queue. */
export function LogCallDialog({ call, onOpenChange }: { call: Call | null; onOpenChange: (o: boolean) => void }) {
  const [outcome, setOutcome] = useState("");
  const [summary, setSummary] = useState("");
  const [callback, setCallback] = useState("");
  const [interest, setInterest] = useState("");
  const [reason, setReason] = useState("");
  const [passNotes, setPassNotes] = useState("");
  const save = useCallMutation((b: Record<string, unknown>) => api.post(`/calls/${call!.id}/log`, b));
  useEffect(() => {
    if (call) {
      setOutcome("");
      setSummary("");
      setCallback("");
      setInterest("");
      setReason("");
      setPassNotes("");
    }
  }, [call]);
  const needsCallback = outcome === "callback";
  const listing = !!call?.property_id;
  // "Not interested" on a listing call means a pass on that listing only.
  const effInterest = interest || (listing && outcome === "not_interested" ? "passed" : "");
  const needsReason = effInterest === "passed";
  const submit = () =>
    save.mutate(
      {
        disposition: outcome, summary: summary.trim() || null, callback_at: fromLocalInput(callback),
        interest_status: effInterest || null, pass_reason: needsReason ? reason : null, pass_notes: needsReason ? passNotes.trim() || null : null,
      },
      { onSuccess: () => { toast.success(callback ? "Call logged, callback booked" : "Call logged"); onOpenChange(false); } },
    );
  return (
    <Dialog
      open={!!call}
      onOpenChange={onOpenChange}
      title={`Log call with ${call?.person_name ?? "buyer"}`}
      description={call?.property_label ? `About ${call.property_label}` : undefined}
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" disabled={!outcome || (needsCallback && !callback) || (needsReason && !reason)} loading={save.isPending} onClick={submit}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Call result" required>
          <Select value={outcome} onChange={(e) => setOutcome(e.target.value)} placeholder="What happened?" options={CALL_OUTCOMES.map((d) => ({ value: d, label: DISPOSITION_LABELS[d] ?? d }))} />
        </Field>
        {outcome === "do_not_call" ? (
          <p className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-ink-2">
            Every phone number of this buyer will be blocked for calls and texts with no end date, and their queued calls are cancelled.
          </p>
        ) : (
          <Field label="Call back on" required={needsCallback} hint="Leave empty if no callback is needed.">
            <Input type="datetime-local" value={callback} onChange={(e) => setCallback(e.target.value)} />
          </Field>
        )}
        <Field label="Notes">
          <Textarea rows={3} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="What was said" />
        </Field>
        {listing && outcome !== "do_not_call" && (
          <div className="space-y-3 border-t border-line pt-3">
            <Field label={`Interest in ${call?.property_label ?? "this listing"}`} hint="Separate from the call result. A pass closes only this listing; the buyer stays open for others.">
              <Select
                value={effInterest}
                onChange={(e) => setInterest(e.target.value)}
                placeholder="No change"
                options={["contacted", "interested", "touring", "offer", "passed"].map((s) => ({ value: s, label: INTEREST_LABELS[s] }))}
              />
            </Field>
            {needsReason && (
              <>
                <Field label="Why did they pass?" required>
                  <Select value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Choose a reason" options={Object.entries(PASS_REASON_LABELS).map(([value, label]) => ({ value, label }))} />
                </Field>
                <Field label="Pass notes">
                  <Input value={passNotes} onChange={(e) => setPassNotes(e.target.value)} placeholder="What they said about this listing" />
                </Field>
              </>
            )}
          </div>
        )}
      </div>
    </Dialog>
  );
}
