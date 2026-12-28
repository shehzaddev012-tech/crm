"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/misc";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDateTime } from "@/lib/utils";

interface Script { key: string; title: string; is_email: boolean; subject: string | null; body: string; customized: boolean; updated_at: string | null }

const USE: Record<string, string> = {
  voicemail: "Read when the call goes to voicemail. Shown in the Log call window.",
  relevance: "Sent after a voicemail, as a cadence email touch.",
  close_loop: "The last touch of the 30 day follow-up, on day 30.",
  live_pass: "For a buyer who passes on the call. Shown in the Log call window.",
};

function ScriptEditor({ s, fields, edit }: { s: Script; fields: string[]; edit: boolean }) {
  const qc = useQueryClient();
  const [subject, setSubject] = useState(s.subject ?? "");
  const [body, setBody] = useState(s.body);
  useEffect(() => { setSubject(s.subject ?? ""); setBody(s.body); }, [s.subject, s.body]);
  const save = useMutation({
    mutationFn: (reset: boolean) => (reset ? api.delete<Script>(`/call-scripts/${s.key}`) : api.put<Script>(`/call-scripts/${s.key}`, { subject: s.is_email ? subject : null, body })),
    onSuccess: (_, reset) => { toast.success(reset ? "Back to the standard script" : "Script saved"); qc.invalidateQueries({ queryKey: ["call-scripts"] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const dirty = body !== s.body || (s.is_email && subject !== (s.subject ?? ""));
  return (
    <Card>
      <CardHeader
        title={s.title}
        description={USE[s.key]}
        actions={s.customized ? <Badge tone="blue">Edited {s.updated_at ? formatDateTime(s.updated_at) : ""}</Badge> : <Badge tone="neutral">Standard</Badge>}
      />
      <CardBody className="space-y-3">
        {s.is_email && (
          <Field label="Subject">
            <Input value={subject} disabled={!edit} onChange={(e) => setSubject(e.target.value)} />
          </Field>
        )}
        <Field label={s.is_email ? "Email" : "Script"} hint={edit ? `Fields: ${fields.map((f) => `{${f}}`).join(" ")}` : undefined}>
          <Textarea rows={s.is_email ? 10 : 5} value={body} disabled={!edit} onChange={(e) => setBody(e.target.value)} />
        </Field>
        {edit && (
          <div className="flex justify-end gap-2">
            {s.customized && <Button size="sm" variant="ghost" loading={save.isPending && save.variables} onClick={() => save.mutate(true)}>Use standard</Button>}
            <Button size="sm" variant="primary" disabled={!dirty || !body.trim()} loading={save.isPending && !save.variables} onClick={() => save.mutate(false)}>Save</Button>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

export default function CallScriptsPage() {
  const { can } = useAuth();
  const { data, isLoading } = useQuery({ queryKey: ["call-scripts"], queryFn: () => api.get<{ items: Script[]; fields: string[] }>("/call-scripts") });
  return (
    <>
      <h1 className="text-[34px] font-semibold leading-tight tracking-tight text-ink">Caller scripts</h1>
      <p className="mt-1 text-[15px] text-ink-2">
        What callers say and send. The call queue fills in the buyer, the listing and the caller. Calls are not recorded or transcribed.
      </p>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        {isLoading || !data ? <Skeleton className="h-64" /> : data.items.map((s) => <ScriptEditor key={s.key} s={s} fields={data.fields} edit={can("outreach", "approve")} />)}
      </div>
    </>
  );
}
