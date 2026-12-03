"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { useUploadDocument } from "@/features/documents/api";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDateTime } from "@/lib/utils";

import { useLogInteraction, type RecordLinks } from "./api";
import { parseEml, type ParsedEmail } from "./parse-eml";

export interface EmailTarget {
  links: RecordLinks;
  /** Where the original .eml file is filed under Documents. */
  document: { entity_type: string; entity_id: string };
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Omit to let the user pick the deal in the dialog. */
  target?: EmailTarget;
}

type DealOption = { id: string; title: string; property_id: string | null };

/** Import a saved email: it joins the email timeline and the original file is kept under Documents. */
export function ImportEmailDialog({ open, onOpenChange, target: fixed }: Props) {
  const { user } = useAuth();
  const log = useLogInteraction();
  const upload = useUploadDocument();
  const [file, setFile] = useState<File | null>(null);
  const [email, setEmail] = useState<ParsedEmail | null>(null);
  const [dealId, setDealId] = useState("");
  const [busy, setBusy] = useState(false);
  const { data: deals } = useQuery({
    queryKey: ["opportunities", "email-picker"],
    queryFn: () => api.get<{ items: DealOption[] }>("/opportunities", { page_size: 100 }),
    enabled: open && !fixed,
  });

  const deal = deals?.items.find((d) => d.id === dealId);
  const target: EmailTarget | undefined =
    fixed ?? (deal && { links: { opportunity_id: deal.id, property_id: deal.property_id ?? undefined }, document: { entity_type: "opportunity", entity_id: deal.id } });

  const choose = async (next: File | undefined) => {
    setFile(null);
    setEmail(null);
    if (!next) return;
    try {
      setEmail(await parseEml(next));
      setFile(next);
    } catch {
      toast.error("That file could not be read as an email (.eml)");
    }
  };

  const submit = async () => {
    if (!email || !file || !target) return;
    setBusy(true);
    try {
      const outbound = !!user?.email && email.fromAddress === user.email.toLowerCase();
      const now = new Date();
      const lines = [`From: ${email.from}`, `To: ${email.to}`];
      if (email.attachments.length) lines.push(`Attachments: ${email.attachments.join(", ")}`);
      await log.mutateAsync({
        ...target.links,
        channel: "email",
        direction: outbound ? "outbound" : "inbound",
        occurred_at: (email.date && email.date < now ? email.date : now).toISOString(),
        // A sender address on an outbound entry would run the send checks; this email is already history.
        contact_value: outbound ? null : email.fromAddress.slice(0, 320),
        subject: email.subject.slice(0, 300),
        summary: `${lines.join("\n")}\n\n${email.body}`.slice(0, 20000),
        loop_closed: true,
        closed_reason: "Imported from a saved email",
      });
      try {
        await upload.mutateAsync({ file, title: email.subject.slice(0, 200), doc_class: "correspondence", ...target.document });
        toast.success("Email imported");
      } catch (e) {
        toast.error(`Added to the timeline, but the file was not saved: ${errorMessage(e)}`);
      }
      onOpenChange(false);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Import email"
      description="Choose a saved .eml file. It is added to the email timeline and kept under Documents."
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" onClick={() => void submit()} loading={busy} disabled={!email || !target}>
            Import email
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        {!fixed && (
          <Field label="Deal">
            <Select value={dealId} onChange={(e) => setDealId(e.target.value)} placeholder="Choose a deal" options={(deals?.items ?? []).map((d) => ({ value: d.id, label: d.title }))} />
          </Field>
        )}
        <Field label="Email file (.eml)">
          <Input type="file" accept=".eml,message/rfc822" onChange={(e) => void choose(e.target.files?.[0])} />
        </Field>
        {email && (
          <dl className="space-y-1 rounded-lg border border-line bg-subtle p-3 text-sm">
            <p className="font-medium text-ink">{email.subject}</p>
            <p className="text-ink-2">From: {email.from}</p>
            <p className="text-ink-2">{email.date ? formatDateTime(email.date.toISOString()) : "No date in the file"}</p>
            <p className="line-clamp-4 whitespace-pre-wrap text-ink-3">{email.body}</p>
          </dl>
        )}
      </div>
    </Dialog>
  );
}
