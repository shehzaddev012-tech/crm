"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { HelpCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { PropertyPicker } from "@/components/data/entity-picker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";

interface Option { id: string; label: string }
interface Match {
  property: Option | null; property_options: Option[];
  deal: Option | null; deal_options: Option[];
  checklist_item: Option | null; checklist_options: Option[];
  suite: string | null; suites: string[]; period: string | null;
  questions: string[]; confident: boolean;
}

/** Where this file belongs: deal, checklist item, suite and period. Unclear points are asked, never guessed. */
export function MatchCard({ documentId }: { documentId: string }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["documents", documentId, "match"], queryFn: () => api.get<Match>(`/documents/${documentId}/match`) });
  const [v, setV] = useState({ property_id: "", opportunity_id: "", dd_item_id: "", suite: "", period: "" });
  useEffect(() => {
    if (!data) return;
    setV({
      property_id: data.property?.id ?? "", opportunity_id: data.deal?.id ?? "", dd_item_id: data.checklist_item?.id ?? "",
      suite: data.suite ?? "", period: data.period ?? "",
    });
  }, [data]);
  const apply = useMutation({
    mutationFn: () =>
      api.post<Match>(`/documents/${documentId}/match`, {
        property_id: v.property_id || null, opportunity_id: v.opportunity_id || null, dd_item_id: v.dd_item_id || null, suite: v.suite || null, period: v.period || null,
      }),
    onSuccess: (m) => {
      qc.setQueryData(["documents", documentId, "match"], m);
      qc.invalidateQueries({ queryKey: ["documents", documentId] });
      qc.invalidateQueries({ queryKey: ["contracts"] });
      toast.success("Filed");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!data) return null;
  const set = (k: keyof typeof v, value: string) => setV((s) => ({ ...s, [k]: value }));
  const edit = can("documents", "edit");

  return (
    <Card>
      <CardHeader
        title="Where it belongs"
        description="Read from the file name, title and text."
        actions={data.confident ? <Badge tone="green">Clear</Badge> : <Badge tone="amber">{data.questions.length} question{data.questions.length === 1 ? "" : "s"}</Badge>}
      />
      <CardBody className="space-y-3">
        {data.questions.length > 0 && (
          <ul className="space-y-1 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            {data.questions.map((q) => (
              <li key={q} className="flex gap-1.5"><HelpCircle className="mt-0.5 size-3.5 shrink-0" /> {q}</li>
            ))}
          </ul>
        )}
        <Field label="Property">
          {data.property_options.length > 1 ? (
            <Select value={v.property_id} onChange={(e) => set("property_id", e.target.value)} placeholder="Choose" options={data.property_options.map((o) => ({ value: o.id, label: o.label }))} />
          ) : (
            <PropertyPicker value={v.property_id || null} onChange={(id) => set("property_id", id ?? "")} />
          )}
        </Field>
        {data.deal_options.length > 0 && (
          <Field label="Deal">
            <Select value={v.opportunity_id} onChange={(e) => set("opportunity_id", e.target.value)} placeholder="None" options={data.deal_options.map((o) => ({ value: o.id, label: o.label }))} />
          </Field>
        )}
        {data.checklist_options.length > 0 && (
          <Field label="Checklist item">
            <Select value={v.dd_item_id} onChange={(e) => set("dd_item_id", e.target.value)} placeholder="None" options={data.checklist_options.map((o) => ({ value: o.id, label: o.label }))} />
          </Field>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Suite">
            {data.suites.length ? (
              <Select value={v.suite} onChange={(e) => set("suite", e.target.value)} placeholder="None" options={data.suites.map((s) => ({ value: s, label: s }))} />
            ) : (
              <Input value={v.suite} onChange={(e) => set("suite", e.target.value)} placeholder="e.g. 104" />
            )}
          </Field>
          <Field label="Period" hint="2026-03, 2026-Q1 or 2026">
            <Input value={v.period} onChange={(e) => set("period", e.target.value)} />
          </Field>
        </div>
        {edit && (
          <div className="flex justify-end">
            <Button size="sm" variant="primary" loading={apply.isPending} disabled={!v.property_id && !v.dd_item_id && !v.suite && !v.period} onClick={() => apply.mutate()}>
              File it
            </Button>
          </div>
        )}
      </CardBody>
    </Card>
  );
}
