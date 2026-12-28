"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";

interface ChannelRow {
  channel: "phone" | "sms" | "email";
  label: string;
  stopped: boolean;
  values: { value: string; label: string | null; allowed: boolean; consent_state: string; suppressed: boolean; reasons: string[] }[];
}
const TITLES = { phone: "Calls", sms: "Texts", email: "Emails" };

/** Calls, texts and emails for one person: what may be used, and a stop for just the channel they asked to stop. */
export function ChannelsCard({ personId }: { personId: string }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const { data = [] } = useQuery({ queryKey: ["channels", personId], queryFn: () => api.get<ChannelRow[]>(`/compliance/people/${personId}/channels`) });
  const [stopping, setStopping] = useState<ChannelRow | null>(null);
  const [source, setSource] = useState("");
  const stop = useMutation({
    mutationFn: (b: { channel: string; source: string }) =>
      api.post<{ restricted: number; calls_cancelled: number; enrollments_exited: number }>(`/compliance/people/${personId}/stop`, b),
    onSuccess: (r) => {
      toast.success(
        `${TITLES[stopping!.channel]} stopped` +
          (r.calls_cancelled ? `, ${r.calls_cancelled} queued touch${r.calls_cancelled === 1 ? "" : "es"} cleared` : "") +
          (r.enrollments_exited ? `, ${r.enrollments_exited} sequence${r.enrollments_exited === 1 ? "" : "s"} ended` : ""),
      );
      setStopping(null);
      qc.invalidateQueries({ queryKey: ["channels", personId] });
      qc.invalidateQueries({ queryKey: ["calls"] });
      qc.invalidateQueries({ queryKey: ["people", personId] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const canStop = can("compliance", "edit") || can("outreach", "create");

  return (
    <Card>
      <CardHeader title="Channels" description="Stop only the channel the person asked about. The other channels stay open." />
      <CardBody className="divide-y divide-line p-0">
        {data.map((c) => (
          <div key={c.channel} className="flex items-start justify-between gap-3 px-5 py-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-ink">{TITLES[c.channel]}</p>
              {c.values.length === 0 && <p className="text-xs text-ink-3">Nothing on file</p>}
              {c.values.map((v) => (
                <p key={v.value} className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-2">
                  <span className="tabular">{v.value}</span>
                  {v.consent_state === "revoked" ? (
                    <Badge tone="red">Stopped</Badge>
                  ) : v.allowed ? (
                    <Badge tone="green">OK</Badge>
                  ) : (
                    <span className="text-amber-700">{v.reasons[0]}</span>
                  )}
                </p>
              ))}
            </div>
            {c.stopped ? (
              <Link href="/do-not-call" className="shrink-0 text-xs text-accent hover:underline">Lift on Do not call</Link>
            ) : (
              canStop && c.values.length > 0 && (
                <Button size="sm" onClick={() => { setSource(""); setStopping(c); }}>Stop {c.label}</Button>
              )
            )}
          </div>
        ))}
      </CardBody>
      <Dialog
        open={!!stopping}
        onOpenChange={(o) => !o && setStopping(null)}
        title={stopping ? `Stop ${stopping.label}` : ""}
        description={
          stopping?.channel === "email"
            ? "Every email address on file is restricted for email and queued emails are cleared. Calls and texts stay open."
            : stopping?.channel === "phone"
              ? "Every number on file is restricted for calls and queued calls are cleared. Texts and email stay open."
              : "Every number on file is restricted for texts. Calls and email stay open."
        }
        footer={
          <>
            <Button onClick={() => setStopping(null)}>Cancel</Button>
            <Button variant="primary" disabled={source.trim().length < 2} loading={stop.isPending} onClick={() => stop.mutate({ channel: stopping!.channel, source: source.trim() })}>
              Stop {stopping?.label}
            </Button>
          </>
        }
      >
        <Field label="How they asked" required>
          <Input value={source} onChange={(e) => setSource(e.target.value)} placeholder="Said on the call, 22 Dec" />
        </Field>
      </Dialog>
    </Card>
  );
}
