"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Mail, RefreshCw, Upload } from "lucide-react";
import Link from "next/link";
import { Suspense, useRef, useState } from "react";
import { toast } from "sonner";

import { SearchInput } from "@/components/data/filters";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/misc";
import { PageSkeleton } from "@/components/layout/page-skeleton";
import { useUrlState } from "@/hooks/use-url-state";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";

interface Reason { label: string; points: number; tone: "good" | "bad" | "neutral" }
interface Listing {
  id: string; source: string; url: string | null; name: string | null; address_line: string | null; city: string | null; state: string | null;
  postal_code: string | null; property_type: string | null; tenant_name: string | null; asking_price: number | null; cap_rate: number | null;
  building_sf: number | null; land_acres: number | null; year_built: number | null; score: number; decision: "pursue" | "watch" | "pass";
  reasons: Reason[]; review: string; first_seen_at: string; last_seen_at: string; seen_count: number; property_id: string | null;
  price_history: { at: string; price: number | null; cap_rate: number | null }[];
}
interface ListOut { items: Listing[]; counts: { decision: Record<string, number>; review: Record<string, number> }; mail_accounts: string[] }
interface IngestOut { found: number; created: number; updated: number; pursue: number; rows?: number }

const DECISION: Record<string, { label: string; tone: Tone }> = {
  pursue: { label: "Pursue", tone: "green" }, watch: { label: "Watch", tone: "amber" }, pass: { label: "Pass", tone: "red" },
};
const SITE: Record<string, string> = { crexi: "Crexi", loopnet: "LoopNet", costar: "CoStar", upload: "File", other: "Email" };
const money = (n: number | null) => (n == null ? "Unpriced" : n >= 1_000_000 ? `$${(n / 1_000_000).toFixed(n >= 10_000_000 ? 1 : 2)}M` : `$${Math.round(n).toLocaleString("en-US")}`);
const ago = (iso: string) => {
  const h = (Date.now() - new Date(iso).getTime()) / 3_600_000;
  return h < 1 ? "just now" : h < 24 ? `${Math.floor(h)}h ago` : `${Math.floor(h / 24)}d ago`;
};
const summary = (r: IngestOut) => `${r.found} listing(s) read: ${r.created} new, ${r.updated} already known${r.pursue ? `, ${r.pursue} to pursue` : ""}`;

function Row({ l, canEdit }: { l: Listing; canEdit: boolean }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const done = () => qc.invalidateQueries({ queryKey: ["market"] });
  const review = useMutation({
    mutationFn: (v: string) => api.post(`/market/listings/${l.id}/review`, { review: v }),
    onSuccess: done, onError: (e) => toast.error(errorMessage(e)),
  });
  const add = useMutation({
    mutationFn: () => api.post<{ property_id: string; existed: boolean }>(`/market/listings/${l.id}/add-property`),
    onSuccess: (r) => { toast.success(r.existed ? "Already in Properties: linked to it" : "Added to Properties"); done(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const d = DECISION[l.decision];
  // The last earlier asking price that differs (an email without a price is not a price change).
  const priced = l.price_history.filter((h) => h.price != null);
  const prev = priced.length > 1 ? priced[priced.length - 2] : null;
  const facts = [
    l.cap_rate != null ? `${l.cap_rate.toFixed(2)}% cap` : null,
    l.building_sf ? `${Math.round(l.building_sf).toLocaleString("en-US")} SF` : null,
    l.land_acres ? `${l.land_acres} AC` : null,
    l.year_built ? `Built ${l.year_built}` : null,
    l.property_type ? l.property_type.replace(/_/g, " ") : null,
  ].filter(Boolean);

  return (
    <>
      <tr className={cn("border-b border-line align-top last:border-0", l.review === "dismissed" && "opacity-60")}>
        <td className="px-4 py-3">
          <div className={cn("grid h-10 w-10 place-items-center rounded-lg text-sm font-semibold tabular",
            l.decision === "pursue" ? "bg-positive-soft text-positive" : l.decision === "watch" ? "bg-caution-soft text-caution" : "bg-negative-soft text-negative")}>
            {l.score}
          </div>
        </td>
        <td className="py-3 pr-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={d.tone} dot>{d.label}</Badge>
            {l.review === "new" && <Badge tone="blue">New</Badge>}
            {l.property_id && <Link href={`/properties/${l.property_id}`} className="text-xs text-accent">In Properties</Link>}
          </div>
          <div className="mt-1 font-medium text-ink">{l.name || l.address_line}</div>
          <div className="text-sm text-ink-2">{[l.address_line, l.city, [l.state, l.postal_code].filter(Boolean).join(" ")].filter(Boolean).join(", ")}</div>
          {facts.length > 0 && <div className="mt-0.5 text-xs text-ink-3">{facts.join(" · ")}</div>}
          <button onClick={() => setOpen((v) => !v)} className="mt-1 text-xs text-accent">{open ? "Hide" : "Why"} {d.label.toLowerCase()}?</button>
        </td>
        <td className="py-3 pr-3 text-right">
          <div className="font-medium tabular text-ink">{money(l.asking_price)}</div>
          {prev && prev.price !== l.asking_price && <div className="text-xs text-ink-3 line-through tabular">{money(prev.price)}</div>}
        </td>
        <td className="py-3 pr-3 text-sm text-ink-2">
          {l.url ? <a href={l.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent">{SITE[l.source] ?? l.source}<ExternalLink className="h-3 w-3" /></a> : SITE[l.source] ?? l.source}
          <div className="text-xs text-ink-3">{ago(l.first_seen_at)}{l.seen_count > 1 ? ` · seen ${l.seen_count}x` : ""}</div>
        </td>
        <td className="py-3 pr-4 text-right">
          {canEdit && (
            <div className="flex justify-end gap-1.5">
              {!l.property_id && l.review !== "dismissed" && <Button size="sm" variant="accent" disabled={add.isPending} onClick={() => add.mutate()}>Add to Properties</Button>}
              {l.review === "dismissed"
                ? <Button size="sm" variant="ghost" onClick={() => review.mutate("new")}>Restore</Button>
                : <Button size="sm" variant="ghost" onClick={() => review.mutate("dismissed")}>Dismiss</Button>}
            </div>
          )}
        </td>
      </tr>
      {open && (
        <tr className="border-b border-line bg-subtle/50">
          <td />
          <td colSpan={4} className="py-2 pr-4">
            <ul className="grid gap-0.5 text-sm">
              {l.reasons.map((r, i) => (
                <li key={i} className="flex gap-2">
                  <span className={cn("w-10 shrink-0 text-right tabular", r.tone === "good" ? "text-positive" : r.tone === "bad" ? "text-negative" : "text-ink-3")}>{r.points > 0 ? `+${r.points}` : r.points || "·"}</span>
                  <span className="text-ink-2">{r.label}</span>
                </li>
              ))}
            </ul>
          </td>
        </tr>
      )}
    </>
  );
}

function OnMarket() {
  const { can } = useAuth();
  const url = useUrlState();
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [paste, setPaste] = useState(false);
  const [text, setText] = useState("");
  const [source, setSource] = useState("crexi");
  const decision = url.get("decision") ?? "";
  const review = url.get("review") ?? "open";
  const q = url.get("q") ?? "";
  const site = url.get("source") ?? "";
  const canEdit = can("properties", "create");

  // Keep the current rows on screen while a new filter loads, so the page does not jump.
  const { data, isLoading, isFetching } = useQuery({
    queryKey: ["market", decision, review, q, site],
    queryFn: () => api.get<ListOut>("/market/listings", { decision: decision || undefined, review, q: q || undefined, source: site || undefined }),
    placeholderData: keepPreviousData,
  });
  const done = () => qc.invalidateQueries({ queryKey: ["market"] });
  const scan = useMutation({
    mutationFn: () => api.post<Record<string, any>>("/market/scan-mail"),
    onSuccess: (r) => {
      const per = Object.entries(r).filter(([k]) => k !== "accounts") as [string, any][];
      const err = per.find(([, v]) => v?.error);
      if (err) toast.error(`${err[0]}: ${err[1].error}`);
      const n = per.reduce((s, [, v]) => s + (v?.created ?? 0), 0);
      const e = per.reduce((s, [, v]) => s + (v?.emails ?? 0), 0);
      toast.success(e ? `${e} new alert email(s) read, ${n} new listing(s)` : "No new alert emails");
      done();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const upload = useMutation({
    mutationFn: (f: File) => { const fd = new FormData(); fd.append("file", f); fd.append("source", "upload"); return api.post<IngestOut>("/market/import", fd); },
    onSuccess: (r) => { toast.success(summary(r)); done(); },
    onError: (e) => toast.error(errorMessage(e)),
    onSettled: () => { if (fileRef.current) fileRef.current.value = ""; },
  });
  const pasteM = useMutation({
    mutationFn: () => api.post<IngestOut>("/market/paste", { text, source }),
    onSuccess: (r) => { toast.success(summary(r)); setPaste(false); setText(""); done(); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const c = data?.counts;
  const total = c ? Object.values(c.decision).reduce((s, n) => s + n, 0) : 0;
  const tabs: [string, string, number | undefined][] = [["", "All", total], ["pursue", "Pursue", c?.decision.pursue], ["watch", "Watch", c?.decision.watch], ["pass", "Pass", c?.decision.pass]];

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[34px] font-semibold leading-tight tracking-tight text-ink">On-market</h1>
          <p className="mt-1 text-[15px] text-ink-2">New Crexi, LoopNet and CoStar listings, scored against the EquitiFy buy box.</p>
        </div>
        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={() => scan.mutate()} disabled={scan.isPending}>
              {scan.isPending ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />} Check alert emails
            </Button>
            <Button variant="secondary" onClick={() => fileRef.current?.click()} disabled={upload.isPending}><Upload className="h-4 w-4" /> Upload export</Button>
            <Button variant="ghost" onClick={() => setPaste(true)}>Paste listing</Button>
            <input ref={fileRef} type="file" accept=".csv,.tsv,.txt,.xlsx" className="hidden" onChange={(e) => e.target.files?.[0] && upload.mutate(e.target.files[0])} />
          </div>
        )}
      </div>

      {data && !data.mail_accounts.length && (
        <div className="mt-4 rounded-lg border border-caution/30 bg-caution-soft px-4 py-3 text-sm text-ink-2">
          Alert emails are read from Gmail. Connect <b>hisham@equitify.net</b> in <Link href="/mail" className="text-accent">Mail & Drive</Link> and new listings come in every 15 minutes.
        </div>
      )}
      {data && data.mail_accounts.length > 0 && (
        <p className="mt-3 text-xs text-ink-3">Reading saved-search alerts from {data.mail_accounts.join(", ")} every 15 minutes.</p>
      )}

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1">
          {tabs.map(([k, l, n]) => (
            <button key={k} onClick={() => url.set({ decision: k || null })} className={cn("rounded-md px-3 py-1.5 text-sm", decision === k ? "bg-ink text-surface" : "text-ink-2 hover:bg-subtle")}>
              {l}{n != null && <span className="ml-1.5 tabular opacity-70">{n}</span>}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <SearchInput placeholder="Search name, city, tenant" className="w-56" value={q} onChange={(v) => url.set({ q: v || null })} />
          <Select className="w-36" value={site} onChange={(e) => url.set({ source: e.target.value || null })}
            options={[{ value: "", label: "All sites" }, { value: "crexi", label: "Crexi" }, { value: "loopnet", label: "LoopNet" }, { value: "costar", label: "CoStar" }, { value: "upload", label: "Uploaded" }]} />
          <Select className="w-40" value={review} onChange={(e) => url.set({ review: e.target.value })}
            options={[{ value: "open", label: "To review" }, { value: "added", label: "Added" }, { value: "dismissed", label: "Dismissed" }, { value: "all", label: "Everything" }]} />
        </div>
      </div>

      <Card className="mt-3">
        {isLoading ? (
          <div className="p-4"><Skeleton className="h-32" /></div>
        ) : !data?.items.length ? (
          <div className="p-6 text-sm text-ink-3">
            No listings here yet. They arrive from the Crexi and LoopNet saved-search emails, or upload an export from Crexi (Export Results) or CoStar.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs text-ink-3">
                  <th className="px-4 py-2 font-medium">Score</th>
                  <th className="py-2 pr-3 font-medium">Listing</th>
                  <th className="py-2 pr-3 text-right font-medium">Price</th>
                  <th className="py-2 pr-3 font-medium">Source</th>
                  <th className="py-2 pr-4" />
                </tr>
              </thead>
              <tbody className={cn("transition-opacity", isFetching && "opacity-60")}>{data.items.map((l) => <Row key={l.id} l={l} canEdit={canEdit} />)}</tbody>
            </table>
          </div>
        )}
      </Card>

      <Dialog open={paste} onOpenChange={setPaste} title="Paste a listing or alert email"
        description="Paste the email or the listing page text. Every address like 123 Main St, Dallas, TX 75201 becomes a listing."
        footer={<><Button variant="ghost" onClick={() => setPaste(false)}>Cancel</Button><Button variant="accent" disabled={text.trim().length < 10 || pasteM.isPending} onClick={() => pasteM.mutate()}>Read listings</Button></>}>
        <div className="grid gap-3">
          <Select value={source} onChange={(e) => setSource(e.target.value)} options={[{ value: "crexi", label: "Crexi" }, { value: "loopnet", label: "LoopNet" }, { value: "costar", label: "CoStar" }]} />
          <Textarea rows={10} value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste here" />
        </div>
      </Dialog>
    </>
  );
}

export default function OnMarketPage() {
  return <Suspense fallback={<PageSkeleton />}><OnMarket /></Suspense>;
}
