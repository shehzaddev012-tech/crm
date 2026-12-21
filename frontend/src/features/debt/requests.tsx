"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { PropertyPicker } from "@/components/data/entity-picker";
import { Button } from "@/components/ui/button";
import { Dialog, Sheet } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { OrganizationPicker } from "@/features/contacts/pickers";
import { api, errorMessage, type Page, type Params } from "@/lib/api";
import { toNumber } from "@/lib/utils";

export const PURPOSES = ["acquisition", "refinance", "construction", "bridge", "other"] as const;
export const PURPOSE_LABELS: Record<string, string> = {
  acquisition: "Acquisition", refinance: "Refinance", construction: "Construction", bridge: "Bridge", other: "Other",
};
export const REQUEST_STATUS_LABELS: Record<string, string> = { open: "Open", won: "Loan chosen", closed: "Closed" };
export const RESPONSES = ["sent", "quoted", "declined", "no_response"] as const;
export const RESPONSE_LABELS: Record<string, string> = {
  sent: "Sent, waiting", quoted: "Quoted", declined: "Declined", no_response: "No response", accepted: "Accepted",
};
export const RESPONSE_TONES: Record<string, "neutral" | "blue" | "green" | "red" | "amber"> = {
  sent: "blue", quoted: "green", declined: "red", no_response: "amber", accepted: "green",
};

export interface RequestLender {
  id: string;
  request_id: string;
  lender_organization_id: string | null;
  lender_name: string;
  contact_name: string | null;
  contact_email: string | null;
  sent_on: string | null;
  follow_up_on: string | null;
  follow_up_overdue: boolean;
  response: string;
  quote_amount: number | null;
  quote_rate: number | null;
  quote_term_months: number | null;
  quote_amortization_months: number | null;
  quote_notes: string | null;
}

export interface LoanRequest {
  id: string;
  title: string;
  property_id: string | null;
  property_label: string | null;
  opportunity_id: string | null;
  purpose: string;
  amount: number | null;
  needed_by: string | null;
  status: string;
  owner_id: string | null;
  owner_name: string | null;
  loan_id: string | null;
  notes: string | null;
  lenders: RequestLender[];
  lender_count: number;
  quote_count: number;
  next_follow_up_on: string | null;
  overdue_follow_ups: number;
  updated_at: string;
}

export function useLoanRequests(params: Params) {
  return useQuery({ queryKey: ["loan-requests", params], queryFn: () => api.get<Page<LoanRequest>>("/loan-requests", params) });
}

export function useLoanRequest(id: string) {
  return useQuery({ queryKey: ["loan-requests", id], queryFn: () => api.get<LoanRequest>(`/loan-requests/${id}`) });
}

/** Any call that returns the updated request; refreshes lists, the request and Home reminders. */
export function useRequestMutation<B>(fn: (body: B) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["loan-requests"] });
      qc.invalidateQueries({ queryKey: ["tasks"] });
      qc.invalidateQueries({ queryKey: ["loans"] });
    },
  });
}

export function LoanRequestSheet({
  open,
  onOpenChange,
  request,
  propertyId,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  request?: LoanRequest | null;
  propertyId?: string;
  onSaved?: (r: LoanRequest) => void;
}) {
  const [title, setTitle] = useState("");
  const [property, setProperty] = useState<string | null>(null);
  const [purpose, setPurpose] = useState("acquisition");
  const [amount, setAmount] = useState("");
  const [neededBy, setNeededBy] = useState("");
  const [notes, setNotes] = useState("");
  const save = useRequestMutation((body: Record<string, unknown>) =>
    request ? api.patch<LoanRequest>(`/loan-requests/${request.id}`, body) : api.post<LoanRequest>("/loan-requests", body),
  );

  useEffect(() => {
    if (!open) return;
    setTitle(request?.title ?? "");
    setProperty(request?.property_id ?? propertyId ?? null);
    setPurpose(request?.purpose ?? "acquisition");
    setAmount(request?.amount?.toString() ?? "");
    setNeededBy(request?.needed_by ?? "");
    setNotes(request?.notes ?? "");
  }, [open, request, propertyId]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const body: Record<string, unknown> = { title: title.trim(), purpose, amount: toNumber(amount), needed_by: neededBy || null, notes: notes.trim() || null };
    if (!request) body.property_id = property;
    save.mutate(body, {
      onSuccess: (r) => {
        toast.success(request ? "Loan request saved" : "Loan request created");
        onOpenChange(false);
        onSaved?.(r as LoanRequest);
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={request ? "Edit loan request" : "New loan request"}
      description="One financing need. Add the lenders you send it to on the next screen."
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" type="submit" form="loan-request-form" loading={save.isPending} disabled={!title.trim()}>
            Save
          </Button>
        </>
      }
    >
      <form id="loan-request-form" onSubmit={submit} className="space-y-4">
        <Field label="Name" required>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Murphy USA acquisition loan" />
        </Field>
        {!request && (
          <Field label="Property">
            <PropertyPicker value={property} onChange={(id) => setProperty(id)} />
          </Field>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Purpose">
            <Select value={purpose} onChange={(e) => setPurpose(e.target.value)} options={PURPOSES.map((p) => ({ value: p, label: PURPOSE_LABELS[p] }))} />
          </Field>
          <Field label="Amount needed ($)">
            <Input type="number" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
          <Field label="Needed by">
            <Input type="date" value={neededBy} onChange={(e) => setNeededBy(e.target.value)} />
          </Field>
        </div>
        <Field label="Notes">
          <Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </form>
    </Sheet>
  );
}

const plusDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

/** Add a lender to a request, or record its response and quote. */
export function LenderDialog({
  open,
  onOpenChange,
  requestId,
  lender,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  requestId: string;
  lender?: RequestLender | null;
}) {
  const [org, setOrg] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [email, setEmail] = useState("");
  const [sentOn, setSentOn] = useState("");
  const [followUp, setFollowUp] = useState("");
  const [response, setResponse] = useState("sent");
  const [qAmount, setQAmount] = useState("");
  const [qRate, setQRate] = useState("");
  const [qTerm, setQTerm] = useState("");
  const [qAmort, setQAmort] = useState("");
  const [qNotes, setQNotes] = useState("");
  const save = useRequestMutation((body: Record<string, unknown>) =>
    lender ? api.patch(`/loan-requests/${requestId}/lenders/${lender.id}`, body) : api.post(`/loan-requests/${requestId}/lenders`, body),
  );

  useEffect(() => {
    if (!open) return;
    setOrg(lender?.lender_organization_id ?? null);
    setName(lender && !lender.lender_organization_id ? lender.lender_name : "");
    setContact(lender?.contact_name ?? "");
    setEmail(lender?.contact_email ?? "");
    setSentOn(lender?.sent_on ?? plusDays(0));
    setFollowUp(lender ? (lender.follow_up_on ?? "") : plusDays(3));
    setResponse(lender?.response ?? "sent");
    setQAmount(lender?.quote_amount?.toString() ?? "");
    setQRate(lender?.quote_rate?.toString() ?? "");
    setQTerm(lender?.quote_term_months?.toString() ?? "");
    setQAmort(lender?.quote_amortization_months?.toString() ?? "");
    setQNotes(lender?.quote_notes ?? "");
  }, [open, lender]);

  const waiting = response === "sent" || response === "no_response";
  const int = (v: string) => (v === "" ? null : Math.round(Number(v)));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const body: Record<string, unknown> = {
      lender_organization_id: org,
      lender_name: org ? null : name.trim() || null,
      contact_name: contact.trim() || null,
      contact_email: email.trim() || null,
      sent_on: sentOn || null,
      follow_up_on: waiting ? followUp || null : null,
      response,
      quote_amount: toNumber(qAmount),
      quote_rate: toNumber(qRate),
      quote_term_months: int(qTerm),
      quote_amortization_months: int(qAmort),
      quote_notes: qNotes.trim() || null,
    };
    save.mutate(body, {
      onSuccess: () => {
        toast.success(lender ? "Lender updated" : "Lender added");
        onOpenChange(false);
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={lender ? `Update ${lender.lender_name}` : "Add a lender"}
      description="A follow-up date puts a reminder on Home until the lender answers."
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" type="submit" form="lender-form" loading={save.isPending} disabled={!org && !name.trim()}>
            Save
          </Button>
        </>
      }
    >
      <form id="lender-form" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <Field label="Lender (from Contacts)">
          <OrganizationPicker value={org} onChange={setOrg} />
        </Field>
        <Field label="Or type the lender's name">
          <Input value={name} onChange={(e) => setName(e.target.value)} disabled={!!org} />
        </Field>
        <Field label="Contact name">
          <Input value={contact} onChange={(e) => setContact(e.target.value)} />
        </Field>
        <Field label="Contact email">
          <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Sent on">
          <Input type="date" value={sentOn} onChange={(e) => setSentOn(e.target.value)} />
        </Field>
        <Field label="Response">
          <Select value={response} onChange={(e) => setResponse(e.target.value)} options={RESPONSES.map((r) => ({ value: r, label: RESPONSE_LABELS[r] }))} />
        </Field>
        {waiting && (
          <Field label="Follow up on">
            <Input type="date" value={followUp} onChange={(e) => setFollowUp(e.target.value)} />
          </Field>
        )}
        {response === "quoted" && (
          <>
            <Field label="Quoted amount ($)">
              <Input type="number" min="0" value={qAmount} onChange={(e) => setQAmount(e.target.value)} />
            </Field>
            <Field label="Rate (%)">
              <Input type="number" min="0" step="0.001" value={qRate} onChange={(e) => setQRate(e.target.value)} />
            </Field>
            <Field label="Term (months)">
              <Input type="number" min="0" value={qTerm} onChange={(e) => setQTerm(e.target.value)} />
            </Field>
            <Field label="Amortization (months)">
              <Input type="number" min="0" value={qAmort} onChange={(e) => setQAmort(e.target.value)} />
            </Field>
            <div className="sm:col-span-2">
              <Field label="Quote notes">
                <Textarea rows={2} value={qNotes} onChange={(e) => setQNotes(e.target.value)} />
              </Field>
            </div>
          </>
        )}
      </form>
    </Dialog>
  );
}
