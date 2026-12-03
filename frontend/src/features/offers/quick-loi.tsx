"use client";

import { useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { formatCurrency, formatDate } from "@/lib/utils";

import type { LoiPayload } from "./api";
import { buildLoiDocx, downloadBlob, fillLoiTemplate, loiFilename } from "./loi-docx";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  deal: { id: string; title: string; property_id: string | null; property_label: string | null; property_city: string | null; property_state: string | null; offer_price: number | null; price_expectation: number | null };
  seller: string | null;
}

/** Create LOI straight from a deal: confirm the buyer, price and terms, then download the Word file. */
export function QuickLoiDialog({ open, onOpenChange, deal, seller }: Props) {
  const [buyer, setBuyer] = useState("EquitiFy");
  const [sellerName, setSellerName] = useState(seller ?? "");
  const [price, setPrice] = useState(String(deal.offer_price ?? ""));
  const [earnest, setEarnest] = useState("");
  const [feasibility, setFeasibility] = useState("30");
  const [closing, setClosing] = useState("30");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const build = (): LoiPayload => {
    const n = Number(price);
    const terms = [
      { key: "price", heading: "Purchase price", text: Number.isFinite(n) && price !== "" ? formatCurrency(n) : "To be agreed" },
      { key: "earnest_money", heading: "Earnest money", text: earnest ? formatCurrency(Number(earnest)) : "To be agreed" },
      { key: "feasibility", heading: "Feasibility period", text: `${feasibility || "30"} days from the effective date` },
      { key: "closing", heading: "Closing", text: `${closing || "30"} days after the feasibility period ends` },
    ];
    return {
      offer_id: deal.id,
      version: 1,
      status: "draft",
      generated_at: new Date().toISOString(),
      opportunity_title: deal.title,
      buyer_entity: buyer.trim() || null,
      seller_name: sellerName.trim() || null,
      property: {
        id: deal.property_id ?? "",
        name: deal.property_label,
        address_line: deal.property_label ?? deal.title,
        city: deal.property_city,
        state: deal.property_state,
        postal_code: null,
      },
      paragraphs: terms,
      underwriting: { uw_model_id: "", version: null, model_price: null, deviation_pct: null },
      approvals: [],
    };
  };

  const download = async (e?: FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    try {
      const loi = build();
      downloadBlob(await buildLoiDocx(loi), loiFilename(loi));
      toast.success("Word file downloaded");
      onOpenChange(false);
    } catch {
      toast.error("Could not create the Word file");
    } finally {
      setBusy(false);
    }
  };

  const fillFromTemplate = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const loi = build();
      downloadBlob(await fillLoiTemplate(file, loi), loiFilename(loi));
      toast.success("Your template was filled and downloaded");
      onOpenChange(false);
    } catch {
      toast.error("That template could not be filled. Check its {merge_fields}.");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Create LOI"
      description={`Confirm the buyer, price and terms for ${deal.title}. Today is ${formatDate(new Date(), "MMM d, yyyy")}.`}
      footer={
        <>
          <input ref={fileRef} type="file" accept=".docx" className="hidden" onChange={(e) => void fillFromTemplate(e.target.files?.[0])} />
          <Button onClick={() => fileRef.current?.click()} disabled={busy}>Use Word template</Button>
          <Button variant="primary" type="submit" form="quick-loi-form" loading={busy}>
            Download Word
          </Button>
        </>
      }
    >
      <form id="quick-loi-form" onSubmit={download} className="grid gap-3 sm:grid-cols-2">
        <Field label="Buyer"><Input value={buyer} onChange={(e) => setBuyer(e.target.value)} /></Field>
        <Field label="Seller"><Input value={sellerName} onChange={(e) => setSellerName(e.target.value)} /></Field>
        <Field label="Offer price ($)"><Input type="number" min="0" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
        <Field label="Earnest money ($)"><Input type="number" min="0" value={earnest} onChange={(e) => setEarnest(e.target.value)} /></Field>
        <Field label="Feasibility (days)"><Input type="number" min="0" value={feasibility} onChange={(e) => setFeasibility(e.target.value)} /></Field>
        <Field label="Closing (days after feasibility)"><Input type="number" min="0" value={closing} onChange={(e) => setClosing(e.target.value)} /></Field>
      </form>
    </Dialog>
  );
}
