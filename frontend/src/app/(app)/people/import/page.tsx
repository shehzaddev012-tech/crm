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

const FIELDS = [
  ["first_name", "First name"], ["last_name", "Last name"], ["full_name", "Full name"], ["email", "Email"], ["phone", "Phone"],
  ["title", "Title"], ["city", "City"], ["state", "State"], ["buyer_type", "Buyer type"], ["linkedin_url", "LinkedIn"], ["tags", "Tags"], ["notes", "Notes"],
] as const;
type FieldKey = (typeof FIELDS)[number][0];

const GUESS: Record<FieldKey, RegExp> = {
  first_name: /^(first|first ?name|given)/i, last_name: /^(last|last ?name|surname|family)/i, full_name: /^(name|full ?name|contact|contact name)$/i,
  email: /e-?mail/i, phone: /(phone|mobile|cell|tel)/i, title: /^(title|job|position)/i, city: /^city/i, state: /^(state|province|st)$/i,
  buyer_type: /(buyer ?type|type)/i, linkedin_url: /linkedin/i, tags: /^(tags?|labels?)/i, notes: /^(notes?|comments?)/i,
};

/** CSV or tab-separated text (Google Sheets copy) -> rows of cells. Handles quoted cells with commas and newlines. */
function parseTable(text: string): string[][] {
  const sep = text.split("\n")[0].includes("\t") ? "\t" : ",";
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"' && cell === "") q = true;
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

interface PreviewRow {
  index: number; name: string; email: string | null; phone: string | null; problems: string[]; warnings: string[];
  duplicate_of_row: number | null; matches: { id: string; name: string; email: string | null; phone: string | null; city: string | null }[]; suggested: string;
}
interface Preview { rows: PreviewRow[]; counts: { total: number; new: number; matches: number; in_file_duplicates: number; problems: number } }
type Choice = { action: string; existing_id: string | null };

const ACTION_LABELS: Record<string, string> = { create: "Create", skip: "Skip", add_to_existing: "Add details to existing", create_anyway: "Create anyway (review later)" };

export default function ImportPeoplePage() {
  const { can } = useAuth();
  const fileRef = useRef<HTMLInputElement>(null);
  const [table, setTable] = useState<string[][]>([]);
  const [paste, setPaste] = useState("");
  const [map, setMap] = useState<Record<number, FieldKey | "">>({});
  const [source, setSource] = useState("Import");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [choices, setChoices] = useState<Record<number, Choice>>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ created: number; created_anyway: number; updated: number; skipped: number; errors: { index: number; message: string }[] } | null>(null);

  const header = table[0] ?? [];
  const body = table.slice(1);

  const load = (text: string, name?: string) => {
    const t = parseTable(text);
    if (t.length < 2) return toast.error("Need a header row and at least one data row");
    const m: Record<number, FieldKey | ""> = {};
    const used = new Set<string>();
    t[0].forEach((h, i) => {
      const f = (Object.keys(GUESS) as FieldKey[]).find((k) => !used.has(k) && GUESS[k].test(h.trim()));
      m[i] = f ?? "";
      if (f) used.add(f);
    });
    setTable(t);
    setMap(m);
    setPreview(null);
    setResult(null);
    if (name) setSource(name.replace(/\.[^.]+$/, ""));
  };

  const rows = useMemo(
    () => body.map((r) => {
      const o: Record<string, string> = {};
      Object.entries(map).forEach(([i, f]) => { if (f && r[Number(i)]?.trim()) o[f] = r[Number(i)].trim(); });
      return o;
    }),
    [body, map],
  );

  const check = async () => {
    setBusy(true);
    try {
      const p = await api.post<Preview>("/people/import/preview", { rows });
      setPreview(p);
      setChoices(Object.fromEntries(p.rows.map((r) => [r.index, { action: r.suggested, existing_id: r.matches[0]?.id ?? null }])));
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const run = async () => {
    setBusy(true);
    try {
      const res = await api.post<NonNullable<typeof result>>("/people/import", {
        source, rows: rows.map((row, i) => ({ row, action: choices[i]?.action ?? "skip", existing_id: choices[i]?.existing_id ?? null })),
      });
      setResult(res);
      toast.success("Import finished");
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (!can("contacts", "create")) return <p className="text-ink-3">You don&apos;t have permission to import contacts.</p>;
  const counts = preview ? Object.values(choices).reduce<Record<string, number>>((a, c) => ({ ...a, [c.action]: (a[c.action] ?? 0) + 1 }), {}) : {};

  return (
    <>
      <Link href="/people" className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-ink-2 hover:text-ink">
        <ChevronLeft className="size-4" /> People
      </Link>
      <h1 className="text-[34px] font-semibold leading-tight tracking-tight text-ink">Import contacts</h1>
      <p className="mt-1 text-[15px] text-ink-2">From a CSV file or rows copied out of Google Sheets. Every row is checked for matches first; nothing is merged without your say.</p>

      {result ? (
        <Card className="mt-6">
          <CardHeader title="Import finished" />
          <CardBody className="space-y-2 text-sm">
            <p>{result.created} created · {result.created_anyway} created over a match (sent to duplicate review) · {result.updated} existing people updated · {result.skipped} skipped</p>
            {result.errors.length > 0 && (
              <ul className="list-disc pl-5 text-negative">
                {result.errors.map((e) => <li key={e.index}>Row {e.index + 2}: {e.message}</li>)}
              </ul>
            )}
            <div className="flex gap-2 pt-2">
              <Link href="/people"><Button variant="primary">Go to people</Button></Link>
              <Button onClick={() => { setTable([]); setPreview(null); setResult(null); setPaste(""); }}>Import another</Button>
            </div>
          </CardBody>
        </Card>
      ) : table.length === 0 ? (
        <Card className="mt-6">
          <CardBody className="space-y-4">
            <Button onClick={() => fileRef.current?.click()}><Upload className="size-4" /> Choose a CSV file</Button>
            <input ref={fileRef} type="file" accept=".csv,.tsv,.txt" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; if (f) load(await f.text(), f.name); e.target.value = ""; }} />
            <Field label="Or paste rows from Google Sheets (with the header row)">
              <Textarea rows={6} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={"First name\tLast name\tEmail\tPhone\nAli\tKhan\tali@example.com\t214-555-0123"} />
            </Field>
            <Button variant="primary" disabled={!paste.trim()} onClick={() => load(paste)}>Use pasted rows</Button>
          </CardBody>
        </Card>
      ) : (
        <>
          <Card className="mt-6">
            <CardHeader title={`1. Match the columns (${body.length} rows)`} actions={<Button size="sm" variant="ghost" onClick={() => { setTable([]); setPreview(null); }}>Start over</Button>} />
            <CardBody className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-3">
                {header.map((h, i) => (
                  <Field key={i} label={h || `Column ${i + 1}`}>
                    <select value={map[i] ?? ""} onChange={(e) => { setMap({ ...map, [i]: e.target.value as FieldKey }); setPreview(null); }} className="h-9 w-full rounded-md border border-line-strong bg-surface px-2 text-sm">
                      <option value="">Don&apos;t import</option>
                      {FIELDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </select>
                  </Field>
                ))}
              </div>
              <Field label="Source (saved on each contact)">
                <Input value={source} onChange={(e) => setSource(e.target.value)} />
              </Field>
              <Button variant="primary" loading={busy} onClick={check}>Check for matches</Button>
            </CardBody>
          </Card>

          {preview && (
            <Card className="mt-6">
              <CardHeader
                title="2. Review"
                description={`${preview.counts.new} new · ${preview.counts.matches} match someone already here · ${preview.counts.in_file_duplicates} repeated in the file · ${preview.counts.problems} with problems`}
                actions={<Button variant="primary" loading={busy} onClick={run}>Import ({(counts.create ?? 0) + (counts.create_anyway ?? 0)} new, {counts.add_to_existing ?? 0} updates)</Button>}
              />
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-line text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                      <th className="px-4 py-2">Row</th><th className="px-4 py-2">Contact</th><th className="px-4 py-2">Checks</th><th className="px-4 py-2">What to do</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {preview.rows.map((r) => {
                      const c = choices[r.index];
                      return (
                        <tr key={r.index} className="align-top">
                          <td className="px-4 py-2 text-ink-3">{r.index + 2}</td>
                          <td className="px-4 py-2">
                            <p className="font-medium text-ink">{r.name || "Unnamed"}</p>
                            <p className="text-xs text-ink-3">{[r.email, r.phone].filter(Boolean).join(" · ")}</p>
                          </td>
                          <td className="space-y-1 px-4 py-2 text-xs">
                            {r.problems.map((p) => <p key={p} className="text-negative">{p}</p>)}
                            {r.warnings.map((p) => <p key={p} className="text-amber-700">{p}</p>)}
                            {r.duplicate_of_row !== null && <p className="text-amber-700">Same person as row {r.duplicate_of_row + 2}</p>}
                            {r.matches.length > 0 && <Badge tone="amber">Matches {r.matches.length} existing</Badge>}
                            {!r.problems.length && !r.matches.length && r.duplicate_of_row === null && <Badge tone="green">New</Badge>}
                          </td>
                          <td className="space-y-1.5 px-4 py-2">
                            <select value={c?.action} onChange={(e) => setChoices({ ...choices, [r.index]: { ...c, action: e.target.value } })} className="h-8 w-full rounded-md border border-line-strong bg-surface px-2 text-sm">
                              {(r.matches.length ? ["add_to_existing", "skip", "create_anyway"] : r.problems.length ? ["skip", "create"] : ["create", "skip"]).map((a) => (
                                <option key={a} value={a}>{ACTION_LABELS[a]}</option>
                              ))}
                            </select>
                            {c?.action === "add_to_existing" && r.matches.length > 1 && (
                              <select value={c.existing_id ?? ""} onChange={(e) => setChoices({ ...choices, [r.index]: { ...c, existing_id: e.target.value } })} className="h-8 w-full rounded-md border border-line-strong bg-surface px-2 text-xs">
                                {r.matches.map((m) => <option key={m.id} value={m.id}>{m.name}{m.city ? `, ${m.city}` : ""}</option>)}
                              </select>
                            )}
                            {c?.action === "add_to_existing" && r.matches.length === 1 && (
                              <Link href={`/people/${r.matches[0].id}`} target="_blank" className="block text-xs text-accent hover:underline">{r.matches[0].name}</Link>
                            )}
                          </td>
                        </tr>
                      );
                    })}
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
