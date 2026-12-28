"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Mail, Paperclip } from "lucide-react";
import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { toast } from "sonner";

import { PropertyPicker } from "@/components/data/entity-picker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { Checkbox, Skeleton } from "@/components/ui/misc";
import { PageSkeleton } from "@/components/layout/page-skeleton";
import { useUrlState } from "@/hooks/use-url-state";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";

import { type DriveItem, type GoogleAccount, type MailItem, useGoogle } from "@/features/google/api";
import { OpportunityPicker } from "@/features/tasks/record-pickers";

const TABS = [["mail", "Mail"], ["drive", "Drive"], ["build", "Build from old mail"]] as const;
const day = (s: string | null) => (s ? new Date(s).toLocaleDateString() : "");

function Accounts({ accounts, configured }: { accounts: GoogleAccount[]; configured: boolean }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const connect = useMutation({
    mutationFn: () => api.post<{ url: string }>("/integrations/google/connect", {}),
    onSuccess: (r) => { window.location.href = r.url; },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/integrations/google/accounts/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["google"] }),
  });
  return (
    <Card>
      <CardHeader
        title="Google accounts"
        description="Mailboxes and Drives the CRM can read. Reading never marks mail as read, and nothing is sent from here."
        actions={can("platform", "edit") && <Button size="sm" onClick={() => connect.mutate()} loading={connect.isPending} disabled={!configured}>Connect Google account</Button>}
      />
      <CardBody>
        {!configured && <p className="text-sm text-negative">Google is not set up on the server (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET).</p>}
        {configured && !accounts.length && <p className="text-sm text-ink-3">No account connected yet. Connect hisham@equitify.net and loans@equitify.net.</p>}
        <ul className="divide-y divide-line">
          {accounts.map((a) => (
            <li key={a.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <div className="flex items-center gap-2">
                <Mail className="h-4 w-4 text-ink-3" />
                <span className="font-medium text-ink">{a.email}</span>
                <Badge tone={a.status === "connected" ? "green" : "red"}>{a.status}</Badge>
                {a.last_error && <span className="text-xs text-negative">{a.last_error}</span>}
              </div>
              {can("platform", "edit") && <Button size="sm" variant="ghost" onClick={() => confirm(`Disconnect ${a.email}?`) && remove.mutate(a.id)}>Disconnect</Button>}
            </li>
          ))}
        </ul>
      </CardBody>
    </Card>
  );
}

function SaveMailDialog({ account, item, onClose }: { account: string; item: MailItem; onClose: () => void }) {
  const qc = useQueryClient();
  const [deal, setDeal] = useState<string | null>(item.guess?.deal?.id ?? null);
  const [property, setProperty] = useState<string | null>(item.guess?.property?.id ?? null);
  const real = item.attachments.filter((a) => !a.inline);
  const [keep, setKeep] = useState<Record<string, boolean>>(Object.fromEntries(real.map((a) => [a.name, true])));
  const save = useMutation({
    mutationFn: () => api.post<{ already: boolean; attachment_document_ids: string[] }>(`/integrations/google/accounts/${account}/mail/${item.id}/save`, {
      opportunity_id: deal, property_id: deal ? null : property, skip_attachments: real.filter((a) => !keep[a.name]).map((a) => a.name),
    }),
    onSuccess: (r) => {
      toast.success(r.already ? "Already saved: nothing was copied again" : `Saved the email${r.attachment_document_ids.length ? ` and ${r.attachment_document_ids.length} attachment(s)` : ""}`);
      qc.invalidateQueries({ queryKey: ["gmail"] });
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Save email" description={item.subject}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={() => save.mutate()} loading={save.isPending}>Save original</Button></>}>
      <div className="space-y-3">
        {item.guess?.property && <p className="text-xs text-ink-3">Suggested from the email: {item.guess.property.label}{item.guess.deal ? ` → ${item.guess.deal.label}` : ""}</p>}
        <Field label="Deal" hint="The email, its attachments and a timeline entry go on this deal.">
          <OpportunityPicker value={deal} onChange={(id) => setDeal(id)} />
        </Field>
        {!deal && <Field label="Or property"><PropertyPicker value={property} onChange={(id) => setProperty(id)} /></Field>}
        {real.length > 0 && (
          <Field label="Attachments" hint="Each becomes its own document. A file already in the CRM is linked, not copied.">
            <div className="space-y-1">{real.map((a) => <Checkbox key={a.name} checked={!!keep[a.name]} onChange={(v) => setKeep({ ...keep, [a.name]: v })} label={a.name} />)}</div>
          </Field>
        )}
      </div>
    </Dialog>
  );
}

function MailTab({ account }: { account: string }) {
  const [q, setQ] = useState("has:attachment newer_than:30d");
  const [search, setSearch] = useState(q);
  const [saving, setSaving] = useState<MailItem | null>(null);
  const { data, isLoading, error } = useQuery({
    queryKey: ["gmail", account, search],
    placeholderData: keepPreviousData,
    queryFn: () => api.get<{ items: MailItem[] }>(`/integrations/google/accounts/${account}/mail`, { q: search }),
  });
  return (
    <Card>
      <CardHeader title="Mail" description="Save an email's original, with its attachments, onto a deal. Each email is saved once and keeps its Gmail link." />
      <CardBody>
        <form className="mb-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); setSearch(q); }}>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Gmail search, e.g. from:broker@x.com has:attachment" />
          <Button type="submit" size="sm">Search</Button>
        </form>
        {isLoading ? <Skeleton className="h-32" /> : error ? <p className="text-sm text-negative">{errorMessage(error)}</p> : !data?.items.length ? <p className="text-sm text-ink-3">No mail matches.</p> : (
          <ul className="divide-y divide-line">
            {data.items.map((m) => (
              <li key={m.id} className="flex items-start justify-between gap-4 py-3 text-sm">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className={cn("truncate text-ink", m.unread && "font-semibold")}>{m.subject}</span>
                    {m.unread && <Badge tone="blue">Unread</Badge>}
                    {m.saved && <Badge tone="green">Saved</Badge>}
                  </div>
                  <div className="truncate text-xs text-ink-3">{m.from} · {day(m.date)}</div>
                  <div className="truncate text-xs text-ink-2">{m.snippet}</div>
                  {m.attachments.filter((a) => !a.inline).length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-2 text-xs text-ink-2">{m.attachments.filter((a) => !a.inline).map((a) => <span key={a.name} className="inline-flex items-center gap-1"><Paperclip className="h-3 w-3" />{a.name}</span>)}</div>
                  )}
                  {m.guess?.property && !m.saved && <div className="mt-1 text-xs text-accent">Looks like {m.guess.property.label}{m.guess.deal ? ` → ${m.guess.deal.label}` : ""}</div>}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <a href={m.link} target="_blank" rel="noreferrer" className="text-ink-3 hover:text-ink" title="Open in Gmail"><ExternalLink className="h-4 w-4" /></a>
                  {m.saved ? (
                    m.saved.opportunity_id ? <Link href={`/pipeline/${m.saved.opportunity_id}`} className="text-xs text-accent">Open deal</Link> : m.saved.document_id && <Link href={`/documents/${m.saved.document_id}`} className="text-xs text-accent">Open file</Link>
                  ) : <Button size="sm" onClick={() => setSaving(m)}>Save</Button>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
      {saving && <SaveMailDialog account={account} item={saving} onClose={() => setSaving(null)} />}
    </Card>
  );
}

function DriveTab({ account }: { account: string }) {
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [deal, setDeal] = useState<string | null>(null);
  const { data, isLoading, error } = useQuery({
    queryKey: ["drive", account, search],
    placeholderData: keepPreviousData,
    queryFn: () => api.get<{ items: DriveItem[] }>(`/integrations/google/accounts/${account}/drive`, { q: search }),
  });
  const save = useMutation({
    mutationFn: (file: string) => api.post<{ document_id: string; already: boolean }>(`/integrations/google/accounts/${account}/drive/save`, { file, ...(deal ? { entity_type: "opportunity", entity_id: deal } : {}) }),
    onSuccess: (r) => { toast.success(r.already ? "Already in the CRM: linked, not copied" : "Filed in Documents"); qc.invalidateQueries({ queryKey: ["drive"] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const [link, setLink] = useState("");
  return (
    <Card>
      <CardHeader title="Drive" description="File originals from Google Drive into Documents. Google Docs, Sheets and Slides are saved as Word, Excel and PowerPoint. Each file is filed once." />
      <CardBody className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="File onto deal (optional)"><OpportunityPicker value={deal} onChange={(id) => setDeal(id)} /></Field>
          <Field label="Or paste a Drive link">
            <div className="flex gap-2"><Input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://drive.google.com/file/d/…" /><Button size="sm" disabled={link.length < 10} loading={save.isPending} onClick={() => save.mutate(link)}>File</Button></div>
          </Field>
        </div>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setSearch(q); }}>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search Drive by name or text" />
          <Button type="submit" size="sm">Search</Button>
        </form>
        {isLoading ? <Skeleton className="h-32" /> : error ? <p className="text-sm text-negative">{errorMessage(error)}</p> : !data?.items.length ? <p className="text-sm text-ink-3">No files.</p> : (
          <ul className="divide-y divide-line">
            {data.items.map((f) => (
              <li key={f.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <div className="min-w-0">
                  <div className="truncate text-ink">{f.name}</div>
                  <div className="text-xs text-ink-3">{f.mime_type.replace("application/vnd.google-apps.", "Google ").replace("application/", "")} · {day(f.modified_at)}</div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {f.link && <a href={f.link} target="_blank" rel="noreferrer" className="text-ink-3 hover:text-ink"><ExternalLink className="h-4 w-4" /></a>}
                  {f.saved?.document_id ? <Link href={`/documents/${f.saved.document_id}`} className="text-xs text-accent">Open file</Link> : <Button size="sm" onClick={() => save.mutate(f.id)} loading={save.isPending && save.variables === f.id}>File</Button>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

interface Preview {
  count: number; messages: { id: string; subject: string; from: string | null; date: string; attachments: string[]; link: string }[];
  first_date: string | null; last_date: string | null; property: { id: string; label: string } | null; existing_deal: { id: string; title: string; stage: string } | null;
  suggested_stage: string; says_closed: boolean; evidence: Record<string, { subject: string; date: string; link: string }[]>; price: number | null; people: { name: string; messages: number }[];
}
const STAGES = ["research", "offer", "under_contract", "due_diligence", "closing"];

function BuildTab({ account }: { account: string }) {
  const [q, setQ] = useState("Vidorra");
  const [p, setP] = useState<Preview | null>(null);
  const [pick, setPick] = useState<Record<string, boolean>>({});
  const [propertyId, setPropertyId] = useState<string | null>(null);
  const [addr, setAddr] = useState({ name: "", address_line: "", city: "", state: "" });
  const [stage, setStage] = useState("research");
  const [price, setPrice] = useState("");
  const [result, setResult] = useState<{ opportunity_id: string; saved: number; already: number; failed: string[]; done: string[] } | null>(null);
  const preview = useMutation({
    mutationFn: () => api.post<Preview>(`/integrations/google/accounts/${account}/build/preview`, { q }),
    onSuccess: (r) => {
      setP(r); setResult(null);
      setPick(Object.fromEntries(r.messages.map((m) => [m.id, true])));
      setPropertyId(r.property?.id ?? null); setStage(r.suggested_stage); setPrice(r.price ? String(r.price) : "");
      setAddr({ name: q, address_line: "", city: "", state: "" });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const run = useMutation({
    mutationFn: () => api.post<typeof result & object>("/integrations/google/build", {
      account_id: account, query: q, message_ids: Object.keys(pick).filter((k) => pick[k]).slice(0, 100),
      property_id: propertyId, property: propertyId ? null : addr, stage, price: price ? Number(price) : null, says_closed: p?.says_closed ?? false,
    }),
    onSuccess: (r) => { setResult(r); toast.success(`Record built: ${r.saved} email(s) saved`); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Card>
      <CardHeader title="Build a record from old mail" description="Search old mail about a property. Check what it found, then build the deal and save every email onto it. A deal the mail says closed waits for a person to confirm the purchase." />
      <CardBody className="space-y-4">
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); preview.mutate(); }}>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Property name, address or Gmail search" />
          <Button type="submit" size="sm" loading={preview.isPending}>Find mail</Button>
        </form>
        {p && (
          <>
            <div className="rounded-md border border-line bg-subtle p-3 text-sm">
              <div><b>{p.count}</b> emails{p.first_date && <> from {day(p.first_date)} to {day(p.last_date)}</>}.</div>
              {p.people.length > 0 && <div className="text-ink-2">People: {p.people.map((x) => x.name).join("; ")}</div>}
              {Object.entries(p.evidence).map(([k, v]) => <div key={k} className="text-ink-2">{k.replace(/_/g, " ")}: {v.slice(0, 3).map((e) => <a key={e.link} href={e.link} target="_blank" rel="noreferrer" className="mr-2 text-accent">{e.subject} ({e.date})</a>)}</div>)}
              {p.says_closed && <div className="mt-1 font-medium text-amber">The mail says this purchase closed. The deal will not be marked closed until someone confirms the purchase on the deal page.</div>}
              {p.existing_deal && <div className="mt-1">Existing deal: <Link href={`/pipeline/${p.existing_deal.id}`} className="text-accent">{p.existing_deal.title}</Link> ({p.existing_deal.stage.replace(/_/g, " ")}): emails will be added to it.</div>}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Property" hint={p.property ? `Found in the mail: ${p.property.label}` : "Not found in the CRM: pick one or enter a new one below."}>
                <PropertyPicker value={propertyId} onChange={(id) => setPropertyId(id)} />
              </Field>
              <Field label="Stage"><Select value={stage} onChange={(e) => setStage(e.target.value)} options={STAGES.map((s) => ({ value: s, label: s.replace(/_/g, " ") }))} /></Field>
              {!propertyId && (
                <>
                  <Field label="New property name"><Input value={addr.name} onChange={(e) => setAddr({ ...addr, name: e.target.value })} /></Field>
                  <Field label="Address"><Input value={addr.address_line} onChange={(e) => setAddr({ ...addr, address_line: e.target.value })} /></Field>
                  <Field label="City"><Input value={addr.city} onChange={(e) => setAddr({ ...addr, city: e.target.value })} /></Field>
                  <Field label="State"><Input value={addr.state} onChange={(e) => setAddr({ ...addr, state: e.target.value })} /></Field>
                </>
              )}
              <Field label="Price seen in the mail"><Input type="number" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
            </div>
            <div className="max-h-72 overflow-auto rounded-md border border-line">
              {p.messages.map((m) => (
                <div key={m.id} className="flex items-center gap-2 border-b border-line px-3 py-1.5 text-xs last:border-0">
                  <Checkbox checked={!!pick[m.id]} onChange={(v) => setPick({ ...pick, [m.id]: v })} />
                  <span className="w-20 shrink-0 text-ink-3">{day(m.date)}</span>
                  <span className="truncate text-ink">{m.subject}</span>
                  {m.attachments.length > 0 && <span className="shrink-0 text-ink-3"><Paperclip className="inline h-3 w-3" />{m.attachments.length}</span>}
                  <a href={m.link} target="_blank" rel="noreferrer" className="ml-auto shrink-0 text-ink-3"><ExternalLink className="h-3 w-3" /></a>
                </div>
              ))}
            </div>
            <div className="flex items-center gap-3">
              <Button onClick={() => run.mutate()} loading={run.isPending} disabled={!propertyId && !addr.address_line}>Build record and save {Object.values(pick).filter(Boolean).length} emails</Button>
              {result && <span className="text-sm text-ink-2">{result.done.join(", ")}{result.done.length ? "; " : ""}{result.saved} saved, {result.already} already saved{result.failed.length ? `, ${result.failed.length} failed` : ""}. <Link href={`/pipeline/${result.opportunity_id}`} className="text-accent">Open deal</Link></span>}
            </div>
          </>
        )}
      </CardBody>
    </Card>
  );
}

function MailView() {
  const url = useUrlState();
  const { data } = useGoogle();
  const tab = url.get("tab") ?? "mail";
  const accounts = data?.accounts ?? [];
  const account = url.get("account") ?? accounts[0]?.id;
  useEffect(() => {
    const ok = url.get("google_connected"), err = url.get("google_error");
    if (ok) toast.success(`Connected ${ok}`);
    if (err) toast.error(err);
    if (ok || err) url.set({ google_connected: null, google_error: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <>
      <h1 className="text-[34px] font-semibold leading-tight tracking-tight text-ink">Mail & Drive</h1>
      <p className="mt-1 text-[15px] text-ink-2">Save email originals and Drive files onto deals, and build records from old mail.</p>
      <div className="mt-6 space-y-4">
        <Accounts accounts={accounts} configured={data?.configured ?? true} />
        {account && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex gap-1">
                {TABS.map(([k, l]) => (
                  <button key={k} onClick={() => url.set({ tab: k })} className={cn("rounded-md px-3 py-1.5 text-sm", tab === k ? "bg-ink text-surface" : "text-ink-2 hover:bg-subtle")}>{l}</button>
                ))}
              </div>
              {accounts.length > 1 && <Select className="w-64" value={account} onChange={(e) => url.set({ account: e.target.value })} options={accounts.map((a) => ({ value: a.id, label: a.email }))} />}
            </div>
            {tab === "mail" && <MailTab key={account} account={account} />}
            {tab === "drive" && <DriveTab key={account} account={account} />}
            {tab === "build" && <BuildTab key={account} account={account} />}
          </>
        )}
      </div>
    </>
  );
}

export default function MailPage() {
  return <Suspense fallback={<PageSkeleton />}><MailView /></Suspense>;
}
