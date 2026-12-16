"use client";

import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { PropertyPicker } from "@/components/data/entity-picker";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { OrganizationPicker } from "@/features/contacts/pickers";
import { errorMessage } from "@/lib/api";
import { titleCase, toNumber } from "@/lib/utils";

import { LOAN_STATUSES, useSaveLoan, type Loan, type LoanInput } from "./api";

/** Offered in the form; older statuses stay valid on records that already have them. */
const FORM_STATUSES = ["requested", "quoted", "approved", "active", "paid_off", "refinanced"];

export function LoanFormSheet({
  open,
  onOpenChange,
  loan,
  propertyId,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  loan?: Loan | null;
  propertyId?: string;
}) {
  const [name, setName] = useState("");
  const [property, setProperty] = useState<string | null>(null);
  const [lender, setLender] = useState<string | null>(null);
  const [status, setStatus] = useState("requested");
  const [amount, setAmount] = useState("");
  const [refinanceOn, setRefinanceOn] = useState("");
  const [notes, setNotes] = useState("");
  const save = useSaveLoan(loan?.id);

  useEffect(() => {
    if (!open) return;
    setName(loan?.name ?? "");
    setProperty(loan?.property_id ?? propertyId ?? null);
    setLender(loan?.lender_organization_id ?? null);
    setStatus(loan?.status ?? "requested");
    setAmount(loan?.current_balance?.toString() ?? "");
    setRefinanceOn(loan?.maturity_on ?? "");
    setNotes(loan?.notes ?? "");
  }, [open, loan, propertyId]);

  const statuses = LOAN_STATUSES.filter((s) => FORM_STATUSES.includes(s) || s === status);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const data = {
      name: name.trim() || null,
      property_id: property,
      lender_organization_id: lender,
      status,
      current_balance: toNumber(amount),
      maturity_on: refinanceOn || null,
      notes: notes.trim() || null,
    };
    save.mutate(data as LoanInput, {
      onSuccess: () => {
        toast.success(loan ? "Loan updated" : "Loan request added");
        onOpenChange(false);
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={loan ? "Edit loan" : "New loan request"}
      description={loan ? loan.label : "Which lender, for which property, and when it needs refinancing."}
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" type="submit" form="loan-form" loading={save.isPending}>
            {loan ? "Save changes" : "Add loan request"}
          </Button>
        </>
      }
    >
      <form id="loan-form" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <Field label="Loan name" className="sm:col-span-2">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Purchase loan" />
        </Field>
        <Field label="Property" className="sm:col-span-2">
          <PropertyPicker value={property} onChange={setProperty} />
        </Field>
        <Field label="Lender" hint="Add lenders under Contacts, then Lenders" className="sm:col-span-2">
          <OrganizationPicker value={lender} onChange={setLender} />
        </Field>
        <Field label="Status">
          <Select value={status} onChange={(e) => setStatus(e.target.value)} options={statuses.map((s) => ({ value: s, label: titleCase(s) }))} />
        </Field>
        <Field label="Loan amount ($)">
          <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="Refinance date" hint="When this loan matures">
          <Input type="date" value={refinanceOn} onChange={(e) => setRefinanceOn(e.target.value)} />
        </Field>
        <Field label="Notes" className="sm:col-span-2">
          <Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </form>
    </Sheet>
  );
}
