"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";

interface DealMail {
  messages: { id: string; account_email: string; thread_id: string; subject: string | null; from: string | null; sent_at: string | null; link: string; document_id: string | null; attachments: number }[];
  lois: { id: string; title: string; filename: string; created_at: string }[];
}

/** Emails saved from Gmail on this deal, and a reply draft in the original thread with the LOI attached. */
export function DealGmailCard({ opportunityId, seller }: { opportunityId: string; seller?: string | null }) {
  const { can } = useAuth();
  const { data } = useQuery({ queryKey: ["deal-gmail", opportunityId], queryFn: () => api.get<DealMail>(`/opportunities/${opportunityId}/gmail`) });
  const [drafting, setDrafting] = useState(false);
  if (!data) return null;
  const threads = [...new Map(data.messages.map((m) => [m.thread_id, m])).values()];
  return (
    <Card>
      <CardHeader
        title="Gmail"
        description="Emails saved from Gmail on this deal, each with a link back to the original."
        actions={can("offers", "create") && threads.length > 0 && data.lois.length > 0 && <Button size="sm" onClick={() => setDrafting(true)}>Draft LOI reply in Gmail</Button>}
      />
      <CardBody>
        {!data.messages.length ? (
          <p className="text-sm text-ink-3">No Gmail saved here yet. Save emails from <Link href="/mail" className="text-accent">Mail & Drive</Link>.</p>
        ) : (
          <ul className="divide-y divide-line">
            {data.messages.map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <div className="min-w-0">
                  <div className="truncate text-ink">{m.subject}</div>
                  <div className="truncate text-xs text-ink-3">{m.from} · {m.sent_at ? new Date(m.sent_at).toLocaleDateString() : ""} · {m.account_email}{m.attachments ? ` · ${m.attachments} attachment(s)` : ""}</div>
                </div>
                <div className="flex shrink-0 items-center gap-3 text-xs">
                  {m.document_id && <Link href={`/documents/${m.document_id}`} className="text-accent">Original</Link>}
                  <a href={m.link} target="_blank" rel="noreferrer" className="text-ink-3 hover:text-ink" title="Open in Gmail"><ExternalLink className="h-4 w-4" /></a>
                </div>
              </li>
            ))}
          </ul>
        )}
        {threads.length > 0 && !data.lois.length && <p className="mt-2 text-xs text-ink-3">Create the LOI to draft it as a reply in the original thread.</p>}
      </CardBody>
      {drafting && <DraftDialog opportunityId={opportunityId} data={data} threads={threads} seller={seller} onClose={() => setDrafting(false)} />}
    </Card>
  );
}

function DraftDialog({ opportunityId, data, threads, seller, onClose }: { opportunityId: string; data: DealMail; threads: DealMail["messages"]; seller?: string | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [thread, setThread] = useState(threads[0].thread_id);
  const [doc, setDoc] = useState(data.lois[0].id);
  const [to, setTo] = useState("");
  const [body, setBody] = useState(`Hi${seller ? ` ${seller.split(" ")[0]}` : ""},\n\nPlease find our letter of intent attached. Happy to walk through any of the terms.\n\nBest regards,`);
  const draft = useMutation({
    mutationFn: () => api.post<{ link: string; to: string }>(`/opportunities/${opportunityId}/gmail-draft`, { thread_id: thread, document_id: doc, to: to || null, body }),
    onSuccess: (r) => {
      toast.success(`Draft to ${r.to} is in Gmail. Review it there and send.`);
      window.open(r.link, "_blank");
      qc.invalidateQueries({ queryKey: ["deal-gmail", opportunityId] });
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Draft LOI reply in Gmail" description="Creates a draft in the original thread with the letter attached. Nothing is sent: a person reviews and sends it from Gmail."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={() => draft.mutate()} loading={draft.isPending}>Create draft</Button></>}>
      <div className="space-y-3">
        <Field label="Thread"><Select value={thread} onChange={(e) => setThread(e.target.value)} options={threads.map((t) => ({ value: t.thread_id, label: `${t.subject ?? "(no subject)"} · ${t.account_email}` }))} /></Field>
        <Field label="Letter"><Select value={doc} onChange={(e) => setDoc(e.target.value)} options={data.lois.map((l) => ({ value: l.id, label: `${l.filename} · ${new Date(l.created_at).toLocaleDateString()}` }))} /></Field>
        <Field label="To" hint="Leave blank to reply to the last sender in the thread."><Input value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        <Field label="Message"><Textarea rows={6} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
      </div>
    </Dialog>
  );
}

/** Deals built from old mail: the purchase is confirmed by a person before the deal can be marked closed. */
export function PurchaseCheckBar({ o }: { o: { id: string; stage: string; purchase_check_needed?: boolean; purchase_confirmed_at?: string | null; purchase_confirm_note?: string | null; closed_price: number | null; closed_on: string | null } }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [price, setPrice] = useState(o.closed_price ? String(o.closed_price) : "");
  const [date, setDate] = useState(o.closed_on ?? "");
  const [note, setNote] = useState("");
  const confirm = useMutation({
    mutationFn: () => api.post(`/opportunities/${o.id}/confirm-purchase`, { closed_price: price ? Number(price) : null, closed_on: date || null, note: note || null }),
    onSuccess: () => { toast.success("Purchase confirmed: the deal can now be marked closed"); qc.invalidateQueries({ queryKey: ["opportunities"] }); qc.invalidateQueries({ queryKey: ["opportunity"] }); setOpen(false); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!o.purchase_check_needed || o.stage === "closed") return null;
  return (
    <div className="mt-5 rounded-md border border-amber/30 bg-amber/10 px-4 py-3 text-sm">
      {o.purchase_confirmed_at ? (
        <p className="text-ink-2">Purchase confirmed {new Date(o.purchase_confirmed_at).toLocaleDateString()}{o.purchase_confirm_note ? `: ${o.purchase_confirm_note}` : ""}. The deal can be marked closed.</p>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="font-medium text-ink">Built from old email, which says this purchase closed. Confirm the purchase before marking it closed.</p>
          {can("pipeline", "edit") && <Button size="sm" onClick={() => setOpen(true)}>Confirm purchase</Button>}
        </div>
      )}
      {open && (
        <Dialog open onOpenChange={setOpen} title="Confirm the purchase" description="Check the closing statement or deed first."
          footer={<><Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={() => confirm.mutate()} loading={confirm.isPending}>Confirm</Button></>}>
          <div className="space-y-3">
            <Field label="Purchase price"><Input type="number" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
            <Field label="Closed on"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
            <Field label="How it was confirmed"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Settlement statement signed 3/14" /></Field>
          </div>
        </Dialog>
      )}
    </div>
  );
}
