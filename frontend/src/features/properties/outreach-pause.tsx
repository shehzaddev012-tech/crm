"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PauseCircle } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDate } from "@/lib/utils";

import type { Property } from "./api";

type P = Property & { outreach_paused_at?: string | null; outreach_pause_reason?: string | null };

/** Hold or lift buyer outreach on a listing. While held, open calls and emails about it are paused in the call queue. */
export function OutreachPauseBar({ p }: { p: P }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const act = useMutation({
    mutationFn: (b: { on: boolean; reason?: string }) => api.post<Property>(`/properties/${p.id}/outreach-pause`, b),
    onSuccess: (next) => {
      qc.setQueryData(["properties", p.id], next);
      qc.invalidateQueries({ queryKey: ["calls"] });
      setOpen(false);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const edit = can("properties", "edit");

  if (p.outreach_paused_at)
    return (
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm">
        <p className="text-amber-900">
          <PauseCircle className="mr-1.5 inline size-4" />
          Outreach paused since {formatDate(p.outreach_paused_at)}: {p.outreach_pause_reason}. Calls and emails about this listing wait until it is lifted.
        </p>
        {edit && <Button size="sm" loading={act.isPending} onClick={() => act.mutate({ on: false })}>Resume outreach</Button>}
      </div>
    );
  if (!edit) return null;
  return (
    <>
      <div className="mb-4 flex justify-end">
        <Button size="sm" variant="ghost" onClick={() => { setReason(""); setOpen(true); }}>
          <PauseCircle className="size-3.5" /> Pause outreach
        </Button>
      </div>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Pause outreach on this listing"
        description="Open calls and emails about this listing show as paused and can't be logged until you resume."
        footer={
          <>
            <Button onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary" disabled={!reason.trim()} loading={act.isPending} onClick={() => act.mutate({ on: true, reason: reason.trim() })}>
              Pause
            </Button>
          </>
        }
      >
        <Field label="Why" required>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Seller reviewing price" />
        </Field>
      </Dialog>
    </>
  );
}
