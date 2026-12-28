"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatCurrency, formatDate } from "@/lib/utils";

import type { LoiPayload, Offer } from "./api";
import { buildLoiDocx, downloadBlob, fillLoiTemplate, loiFilename } from "./loi-docx";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  deal: { id: string; title: string; property_id: string | null; property_label: string | null; property_city: string | null; property_state: string | null; offer_price: number | null; price_expectation: number | null };
  seller: string | null;
}

/** Create LOI straight from a deal: confirm the buyer, price and terms. The offer is saved on the deal, the Word
 *  letter is filed in the deal's documents, and a copy is downloaded. */
export function QuickLoiDialog({ open, onOpenChange, deal, seller }: Props) {
  const [buyer, setBuyer] = useState("EquitiFy");
  const [sellerName, setSellerName] = useState(seller ?? "");
  const [price, setPrice] = useState(String(deal.offer_price ?? ""));
  const [earnest, setEarnest] = useState("");
  const [feasibility, setFeasibility] = useState("30");
  const [closing, setClosing] = useState("30");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const { can } = useAuth();
  const qc = useQueryClient();
  const days = (v: string) => (v === "" ? null : Math.max(0, Math.round(Number(v))));

  /** Save the terms as an offer on the deal. Returns null (and says why) when it can't be saved. */
  const saveOffer = async (): Promise<Offer | null> => {
    if (!can("offers", "create")) return null;
    const n = Number(price);
    if (!(n > 0)) {
      toast.warning("Enter an offer price to save this LOI as an offer on the deal.");
      return null;
    }
    try {
      const offer = await api.post<Offer>("/offers", {
        opportunity_id: deal.id,
        price: n,
        earnest_money: earnest === "" ? null : Number(earnest),
        feasibility_days: days(feasibility),
        closing_days: days(closing),
        buyer_entity: buyer.trim() || null,
        seller_name: sellerName.trim() || null,
      });
      qc.invalidateQueries({ queryKey: ["offers"] });
      return offer;
    } catch (e) {
      toast.error(`The offer could not be saved: ${errorMessage(e)}`);
      return null;
    }
  };

  /** File the generated letter in the deal's documents. */
  const fileLetter = async (blob: Blob, name: string) => {
    if (!can("documents", "create")) return false;
    const fd = new FormData();
    fd.append("file", new File([blob], name, { type: blob.type || "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }));
    fd.append("title", name.replace(/\.docx$/i, ""));
    fd.append("doc_class", "loi");
    fd.append("entity_type", "opportunity");
    fd.append("entity_id", deal.id);
    fd.append("auto_extract", "false");
    try {
      await api.post("/documents", fd);
      qc.invalidateQueries({ queryKey: ["documents"] });
      return true;
    } catch (e) {
      toast.error(`The letter could not be filed in documents: ${errorMessage(e)}`);
      return false;
    }
  };

  const finish = async (make: (loi: LoiPayload) => Promise<Blob>, what: string) => {
    const offer = await saveOffer();
    const loi = build(offer);
    const blob = await make(loi);
    const name = loiFilename(loi);
    downloadBlob(blob, name);
    const filed = await fileLetter(blob, name);
    toast.success([what, offer && `saved as offer v${offer.version}`, filed && "filed in the deal's documents"].filter(Boolean).join(", "));
    onOpenChange(false);
  };

  const build = (offer: Offer | null): LoiPayload => {
    const n = Number(price);
    const terms = [
      { key: "price", heading: "Purchase price", text: Number.isFinite(n) && price !== "" ? formatCurrency(n) : "To be agreed" },
      { key: "earnest_money", heading: "Earnest money", text: earnest ? formatCurrency(Number(earnest)) : "To be agreed" },
      { key: "feasibility", heading: "Feasibility period", text: `${feasibility || "30"} days from the effective date` },
      { key: "closing", heading: "Closing", text: `${closing || "30"} days after the feasibility period ends` },
    ];
    return {
      offer_id: offer?.id ?? deal.id,
      version: offer?.version ?? 1,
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
      await finish(buildLoiDocx, "Word file downloaded");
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
      await finish((loi) => fillLoiTemplate(file, loi), "Your template was filled and downloaded");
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
      description={`Confirm the buyer, price and terms for ${deal.title}. The offer is saved on the deal and the letter is filed in its documents. Today is ${formatDate(new Date(), "MMM d, yyyy")}.`}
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
