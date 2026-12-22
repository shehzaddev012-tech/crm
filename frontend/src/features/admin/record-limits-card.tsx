"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { PropertyPicker } from "@/components/data/entity-picker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field, Select } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/misc";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";

import { OpportunityPicker } from "@/features/tasks/record-pickers";
import type { AdminUser } from "./api";

type U = AdminUser & { record_scope?: string; ai_access?: boolean };
interface Grant { id: string; entity_type: "property" | "opportunity"; entity_id: string; label: string }

/** Which records this person (and the AI acting for them) may see. */
export function RecordLimitsCard({ user }: { user: U }) {
  const { can } = useAuth();
  const edit = can("users", "edit");
  const qc = useQueryClient();
  const grants = useQuery({ queryKey: ["users", user.id, "grants"], queryFn: () => api.get<Grant[]>(`/users/${user.id}/grants`) });
  const [kind, setKind] = useState<"property" | "opportunity">("property");
  const [pick, setPick] = useState<string | null>(null);
  const onErr = (e: unknown) => toast.error(errorMessage(e));
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["users", user.id] });
  };
  const save = useMutation({ mutationFn: (b: Record<string, unknown>) => api.patch(`/users/${user.id}`, b), onSuccess: refresh, onError: onErr });
  const add = useMutation({
    mutationFn: () => api.post(`/users/${user.id}/grants`, { entity_type: kind, entity_id: pick }),
    onSuccess: () => { setPick(null); refresh(); toast.success("Shared"); },
    onError: onErr,
  });
  const remove = useMutation({ mutationFn: (id: string) => api.delete<unknown>(`/users/${user.id}/grants/${id}`), onSuccess: refresh, onError: onErr });
  const assigned = user.record_scope === "assigned";

  return (
    <Card>
      <CardHeader
        title="Record limits"
        description="On top of the role. The AI acting for this person sees exactly what they see."
        actions={user.role.key === "admin" ? <Badge tone="neutral">Admins see everything</Badge> : undefined}
      />
      <CardBody className="space-y-4">
        <Field label="Records" hint={assigned ? "Their own deals, the records shared below, and the properties and files of those." : "Every record their role allows."}>
          <Select
            value={user.record_scope ?? "all"}
            disabled={!edit}
            onChange={(e) => save.mutate({ record_scope: e.target.value })}
            options={[{ value: "all", label: "All records" }, { value: "assigned", label: "Only assigned and shared records" }]}
          />
        </Field>
        <Checkbox checked={user.ai_access !== false} onChange={(v) => edit && save.mutate({ ai_access: v })} label="AI features may act for this person" />

        {assigned && (
          <div className="space-y-2 border-t border-line pt-3">
            <p className="text-sm font-medium text-ink">Shared with them</p>
            {(grants.data ?? []).length === 0 && <p className="text-xs text-ink-3">Nothing shared yet: they see only deals they own.</p>}
            {(grants.data ?? []).map((g) => (
              <div key={g.id} className="flex items-center justify-between gap-2 text-sm">
                <Link href={g.entity_type === "property" ? `/properties/${g.entity_id}` : `/pipeline/${g.entity_id}`} className="text-ink-2 hover:text-accent">
                  <Badge tone="outline">{g.entity_type === "property" ? "Property" : "Deal"}</Badge> {g.label}
                </Link>
                {edit && (
                  <Button size="icon-sm" variant="ghost" aria-label="Stop sharing" onClick={() => remove.mutate(g.id)}>
                    <Trash2 className="size-3.5" />
                  </Button>
                )}
              </div>
            ))}
            {edit && (
              <div className="flex flex-wrap items-end gap-2 pt-1">
                <div className="w-32">
                  <Select value={kind} onChange={(e) => { setKind(e.target.value as "property" | "opportunity"); setPick(null); }} options={[{ value: "property", label: "Property" }, { value: "opportunity", label: "Deal" }]} />
                </div>
                <div className="min-w-[200px] flex-1">
                  {kind === "property" ? <PropertyPicker value={pick} onChange={(id) => setPick(id)} /> : <OpportunityPicker value={pick} onChange={(id) => setPick(id)} />}
                </div>
                <Button size="sm" disabled={!pick} loading={add.isPending} onClick={() => add.mutate()}>Share</Button>
              </div>
            )}
          </div>
        )}
      </CardBody>
    </Card>
  );
}
