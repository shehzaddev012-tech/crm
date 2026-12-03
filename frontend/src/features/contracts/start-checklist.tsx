"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/api";

import { useTemplates, type Contract } from "./api";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Omit to let the user pick the deal in the dialog. */
  deal?: ChecklistDeal;
}

type ChecklistDeal = { id: string; title: string; property_id: string | null; property_label: string | null };

/** Start a deal's diligence checklist from just the property and the lease type. */
export function StartChecklistDialog({ open, onOpenChange, deal: fixedDeal }: Props) {
  const qc = useQueryClient();
  const { data: templates } = useTemplates();
  const [template, setTemplate] = useState("");
  const [busy, setBusy] = useState(false);
  const [dealId, setDealId] = useState("");
  const { data: deals } = useQuery({
    queryKey: ["opportunities", "checklist-picker"],
    queryFn: () => api.get<{ items: ChecklistDeal[] }>("/opportunities", { page_size: 100 }),
    enabled: open && !fixedDeal,
  });
  const deal = fixedDeal ?? deals?.items.find((d) => d.id === dealId);

  const options = (templates ?? [])
    .filter((t) => t.is_active)
    .sort((a, b) => Number(/lease/i.test(b.name)) - Number(/lease/i.test(a.name)))
    .map((t) => ({ value: t.id, label: t.name }));

  const start = async () => {
    if (!deal) return;
    setBusy(true);
    try {
      const contract = await api.post<Contract>("/contracts", {
        title: deal.title,
        opportunity_id: deal.id,
        property_id: deal.property_id,
        parties: [],
        key_terms: {},
        tags: [],
      });
      await api.post(`/contracts/${contract.id}/apply-template`, { template_id: template || null });
      void qc.invalidateQueries({ queryKey: ["contracts"] });
      toast.success("Checklist started");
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
      title="Start checklist"
      description="Pick the lease type. The checklist loads the documents that type needs."
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" onClick={() => void start()} loading={busy} disabled={!deal}>
            Start checklist
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        {fixedDeal ? (
          <Field label="Property">
            <p className="rounded-lg border border-line bg-subtle px-3 py-2 text-sm text-ink">{fixedDeal.property_label ?? fixedDeal.title}</p>
          </Field>
        ) : (
          <Field label="Deal">
            <Select value={dealId} onChange={(e) => setDealId(e.target.value)} placeholder="Choose a deal" options={(deals?.items ?? []).map((d) => ({ value: d.id, label: d.title }))} />
          </Field>
        )}
        <Field label="Lease type">
          <Select value={template} onChange={(e) => setTemplate(e.target.value)} placeholder="Choose a lease type" options={options} />
        </Field>
      </div>
    </Dialog>
  );
}
