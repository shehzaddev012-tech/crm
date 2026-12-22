"use client";

import { ChevronLeft, Upload } from "lucide-react";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field, Input, Textarea } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { parseTable } from "@/lib/table";
import { formatCurrency, formatDate } from "@/lib/utils";

const FIELDS = [
  ["property", "Property name"], ["address", "Address"], ["city", "City"], ["state", "State"], ["postal_code", "ZIP"],
  ["buyer", "Buyer"], ["seller", "Seller"], ["price", "Price"], ["status", "Status"],
  ["contract_date", "Contract date"], ["dd_date", "Due diligence ends"], ["closing_date", "Closing date"], ["closed_date", "Closed on"],
  ["lender", "Lender"], ["loan_amount", "Loan amount"], ["commission", "Commission ($)"], ["commission_pct", "Commission %"],
  ["agent", "Agent"], ["notes", "Notes"],
] as const;
type FieldKey = (typeof FIELDS)[number][0];

const GUESS: [FieldKey, RegExp][] = [
  ["commission_pct", /(comm|fee).*(%|pct|percent|rate)/i], ["commission", /^(commission|comm|fee|gci)/i],
  ["loan_amount", /loan.*(amount|amt|size)|^loan$/i], ["lender", /lender|bank/i],
  ["contract_date", /(contract|psa|effective|executed)/i], ["dd_date", /(diligence|\bdd\b|inspection)/i],
  ["closed_date", /(closed|close date actual|funded)/i], ["closing_date", /(closing|coe|close)/i],
  ["address", /(address|street)/i], ["postal_code", /^(zip|postal)/i], ["city", /^city/i], ["state", /^(state|st)$/i],
  ["property", /(property|asset|deal|tenant|name)/i], ["buyer", /(buyer|purchaser)/i], ["seller", /seller/i],
  ["price", /(price|amount|value)/i], ["status", /(status|stage)/i], ["agent", /(agent|broker)/i], ["notes", /(notes?|comments?)/i],
];

interface Party { name: string; match: { id: string; name: string; kind?: string } | null }
interface PreviewRow {
  index: number; property: { id: string; label: string } | null; property_new: string | null; deal: { id: string; title: string; stage: string } | null;
  stage: string; buyer: Party | null; lender: Party | null; agent: { id: string; name: string } | null;
  price: number | null; contract_on: string | null; dd_on: string | null; closing_on: string | null; closed_on: string | null; loan_amount: number | null; gross: number | null;
  problems: string[]; warnings: string[]; suggested: string;
}
interface Preview { rows: PreviewRow[]; counts: { total: number; new_properties: number; existing_deals: number; problems: number } }
interface Result { imported: number; skipped: number; results: { index: number; deal_id?: string; done?: string[]; error?: string }[] }

const stageLabel = (s: string) => s.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

export default function ImportSheetPage() {
  const { can } = useAuth();
  const fileRef = useRef<HTMLInputElement>(null);
  const [table, setTable] = useState<string[][]>([]);
  const [paste, setPaste] = useState("");
  const [map, setMap] = useState<Record<number, FieldKey | "">>({});
  const [source, setSource] = useState("Commercial sheet");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [choices, setChoices] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const header = table[0] ?? [];
  const body = table.slice(1);

  const load = (text: string) => {
    const t = parseTable(text);
    if (t.length < 2) return toast.error("Need a header row and at least one data row");
    const m: Record<number, FieldKey | ""> = {};
    const used = new Set<string>();
    t[0].forEach((h, i) => {
      const hit = GUESS.find(([k, re]) => !used.has(k) && re.test(h.trim()));
      m[i] = hit?.[0] ?? "";
      if (hit) used.add(hit[0]);
    });
    setTable(t);
    setMap(m);
    setPreview(null);
    setResult(null);
  };

  const rows = useMemo(
    () => body.map((r) => {
      const o: Record<string, string> = {};
      Object.entries(map).forEach(([i, f]) => { if (f && r[Number(i)]?.trim()) o[f] = r[Number(i)].trim(); });
      return o;
    }),
    [body, map],
  );

  const call = async <T,>(fn: () => Promise<T>, then: (r: T) => void) => {
    setBusy(true);
    try { then(await fn()); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  const check = () =>
    call(() => api.post<Preview>("/opportunities/import/preview", { rows }), (p) => {
      setPreview(p);
      setChoices(Object.fromEntries(p.rows.map((r) => [r.index, r.suggested])));
    });
  const run = () =>
    call(() => api.post<Result>("/opportunities/import", { source, rows: rows.map((row, i) => ({ row, action: choices[i] ?? "skip" })) }), (r) => {
      setResult(r);
      toast.success("Import finished");
    });

  if (!can("pipeline", "approve")) return <p className="text-ink-3">Importing the commercial sheet needs deal approval permission.</p>;
  const toImport = Object.values(choices).filter((c) => c === "import").length;

  return (
    <>
      <Link href="/pipeline" className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-ink-2 hover:text-ink">
        <ChevronLeft className="size-4" /> Deals
      </Link>
      <h1 className="text-[34px] font-semibold leading-tight tracking-tight text-ink">Import the commercial sheet</h1>
      <p className="mt-1 text-[15px] text-ink-2">
        One row per deal. Buyer, dates, price, lender and commission go onto the deal, its property, a loan and a commission record. Every row is checked first; importing the same sheet again updates, it never duplicates.
      </p>

      {result ? (
        <Card className="mt-6">
          <CardHeader title="Import finished" description={`${result.imported} rows imported · ${result.skipped} skipped · ${result.results.filter((r) => r.error).length} failed`} />
          <CardBody className="space-y-1 text-sm">
            {result.results.map((r) => (
              <p key={r.index} className={r.error ? "text-negative" : "text-ink-2"}>
                Row {r.index + 2}: {r.error ?? (r.done?.length ? r.done.join(", ") : "already up to date")}
                {r.deal_id && <Link href={`/pipeline/${r.deal_id}`} className="ml-2 text-accent hover:underline">Open deal</Link>}
              </p>
            ))}
            <div className="flex gap-2 pt-3">
              <Link href="/pipeline"><Button variant="primary">Go to deals</Button></Link>
              <Button onClick={() => { setTable([]); setPreview(null); setResult(null); setPaste(""); }}>Import another</Button>
            </div>
          </CardBody>
        </Card>
      ) : table.length === 0 ? (
        <Card className="mt-6">
          <CardBody className="space-y-4">
            <Button onClick={() => fileRef.current?.click()}><Upload className="size-4" /> Choose a CSV file</Button>
            <input ref={fileRef} type="file" accept=".csv,.tsv,.txt" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; if (f) load(await f.text()); e.target.value = ""; }} />
            <Field label="Or paste rows from the Google Sheet (with the header row)">
              <Textarea rows={6} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={"Property\tAddress\tCity\tBuyer\tPrice\tContract date\tClosing date\tLender\tCommission %"} />
            </Field>
            <Button variant="primary" disabled={!paste.trim()} onClick={() => load(paste)}>Use pasted rows</Button>
          </CardBody>
        </Card>
      ) : (
        <>
          <Card className="mt-6">
            <CardHeader title={`1. Match the columns (${body.length} rows)`} actions={<Button size="sm" variant="ghost" onClick={() => { setTable([]); setPreview(null); }}>Start over</Button>} />
            <CardBody className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {header.map((h, i) => (
                  <Field key={i} label={h || `Column ${i + 1}`}>
                    <select value={map[i] ?? ""} onChange={(e) => { setMap({ ...map, [i]: e.target.value as FieldKey }); setPreview(null); }} className="h-9 w-full rounded-md border border-line-strong bg-surface px-2 text-sm">
                      <option value="">Don&apos;t import</option>
                      {FIELDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </select>
                  </Field>
                ))}
              </div>
              <Field label="Source (saved on new deals, buyers and commissions)">
                <Input value={source} onChange={(e) => setSource(e.target.value)} />
              </Field>
              <Button variant="primary" loading={busy} onClick={check}>Check rows</Button>
            </CardBody>
          </Card>

          {preview && (
            <Card className="mt-6">
              <CardHeader
                title="2. Review"
                description={`${preview.counts.total} rows · ${preview.counts.existing_deals} update a deal already here · ${preview.counts.new_properties} new properties · ${preview.counts.problems} with problems`}
                actions={<Button variant="primary" disabled={!toImport} loading={busy} onClick={run}>Import {toImport} row{toImport === 1 ? "" : "s"}</Button>}
              />
              <div className="overflow-x-auto">
                <table className="w-full min-w-[980px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-line text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                      <th className="px-4 py-2">Row</th><th className="px-4 py-2">Property and deal</th><th className="px-4 py-2">Buyer</th>
                      <th className="px-4 py-2">Dates</th><th className="px-4 py-2">Money</th><th className="px-4 py-2">Checks</th><th className="px-4 py-2">Import</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {preview.rows.map((r) => (
                      <tr key={r.index} className="align-top">
                        <td className="px-4 py-2 text-ink-3">{r.index + 2}</td>
                        <td className="px-4 py-2">
                          {r.property ? (
                            <Link href={`/properties/${r.property.id}`} target="_blank" className="font-medium text-ink hover:text-accent">{r.property.label}</Link>
                          ) : r.property_new ? (
                            <p className="font-medium text-ink">{r.property_new} <Badge tone="blue">New property</Badge></p>
                          ) : <p className="text-ink-3">—</p>}
                          <p className="text-xs text-ink-3">
                            {r.deal ? `Updates deal (${stageLabel(r.deal.stage)})` : "New deal"} → {stageLabel(r.stage)}
                          </p>
                        </td>
                        <td className="px-4 py-2 text-xs">
                          {r.buyer ? <p>{r.buyer.name} {r.buyer.match ? <Badge tone="green">Found</Badge> : <Badge tone="blue">New</Badge>}</p> : <span className="text-ink-3">—</span>}
                          {r.lender && <p className="mt-1 text-ink-3">Lender: {r.lender.name} {r.lender.match ? "" : "(new)"}</p>}
                        </td>
                        <td className="px-4 py-2 text-xs text-ink-2">
                          {r.contract_on && <p>Contract {formatDate(r.contract_on)}</p>}
                          {r.dd_on && <p>DD ends {formatDate(r.dd_on)}</p>}
                          {r.closing_on && <p>Closing {formatDate(r.closing_on)}</p>}
                          {r.closed_on && <p>Closed {formatDate(r.closed_on)}</p>}
                        </td>
                        <td className="px-4 py-2 text-xs text-ink-2">
                          {r.price != null && <p>Price {formatCurrency(r.price)}</p>}
                          {r.loan_amount != null && <p>Loan {formatCurrency(r.loan_amount)}</p>}
                          {r.gross != null && <p>Commission {formatCurrency(r.gross)}{r.agent ? ` · ${r.agent.name}` : ""}</p>}
                        </td>
                        <td className="space-y-1 px-4 py-2 text-xs">
                          {r.problems.map((p) => <p key={p} className="text-negative">{p}</p>)}
                          {r.warnings.map((p) => <p key={p} className="text-amber-700">{p}</p>)}
                          {!r.problems.length && !r.warnings.length && <Badge tone="green">OK</Badge>}
                        </td>
                        <td className="px-4 py-2">
                          <select value={choices[r.index]} disabled={r.problems.length > 0} onChange={(e) => setChoices({ ...choices, [r.index]: e.target.value })} className="h-8 rounded-md border border-line-strong bg-surface px-2 text-sm">
                            <option value="import">Import</option>
                            <option value="skip">Skip</option>
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </>
      )}
    </>
  );
}
