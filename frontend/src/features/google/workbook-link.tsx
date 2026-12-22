"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/api";

import { useGoogle } from "./api";

interface WorkbookLink { file_id: string; gid: string | null; file_name: string | null; account_id: string; last_synced_at: string | null; last_result: { created?: number; filled?: number; conflicts?: number } | null; last_error: string | null }

/** The property's tab in the Drive checklist workbook: synced every 30 minutes and on demand. */
export function WorkbookLinkCard({ contractId, editable }: { contractId: string; editable: boolean }) {
  const qc = useQueryClient();
  const google = useGoogle();
  const { data: link } = useQuery({ queryKey: ["workbook-link", contractId], queryFn: () => api.get<WorkbookLink | null>(`/contracts/${contractId}/workbook-link`) });
  const accounts = (google.data?.accounts ?? []).filter((a) => a.can_drive);
  const [url, setUrl] = useState("");
  const [account, setAccount] = useState("");
  const refresh = () => ["workbook-link", "dd-items", "worksheet-conflicts", "contracts"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  const save = useMutation({
    mutationFn: () => api.put(`/contracts/${contractId}/workbook-link`, { account_id: account || accounts[0]?.id, url }),
    onSuccess: () => { setUrl(""); refresh(); sync.mutate(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const sync = useMutation({
    mutationFn: () => api.post<{ created?: number; filled?: number; conflicts?: number }>(`/contracts/${contractId}/workbook-sync`),
    onSuccess: (r) => { toast.success(`Workbook synced: ${r.created ?? 0} new, ${r.filled ?? 0} filled, ${r.conflicts ?? 0} conflicts`); refresh(); },
    onError: (e) => { toast.error(errorMessage(e)); refresh(); },
  });
  const sheetUrl = link ? `https://docs.google.com/spreadsheets/d/${link.file_id}/edit${link.gid ? `#gid=${link.gid}` : ""}` : null;
  return (
    <Card>
      <CardHeader
        title="Checklist workbook"
        description="This property's tab in the Google Drive checklist workbook. It syncs every 30 minutes: new rows become items, blanks are filled and disagreements become conflicts."
        actions={link && editable && <Button size="sm" variant="ghost" onClick={() => sync.mutate()} loading={sync.isPending}>Sync now</Button>}
      />
      <CardBody className="space-y-2 text-sm">
        {link && (
          <div className="space-y-1">
            <a href={sheetUrl!} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent">{link.file_name ?? "Workbook"}{link.gid ? ` (tab ${link.gid})` : ""}<ExternalLink className="h-3 w-3" /></a>
            <p className="text-xs text-ink-3">
              {link.last_synced_at ? `Last synced ${new Date(link.last_synced_at).toLocaleString()}` : "Not synced yet"}
              {link.last_result && ` · ${link.last_result.created ?? 0} new, ${link.last_result.filled ?? 0} filled, ${link.last_result.conflicts ?? 0} conflicts`}
            </p>
            {link.last_error && <p className="text-xs text-negative">Last sync failed: {link.last_error}</p>}
          </div>
        )}
        {editable && (accounts.length ? (
          <div className="flex flex-wrap gap-2">
            <Input className="min-w-72 flex-1" value={url} onChange={(e) => setUrl(e.target.value)} placeholder={link ? "Paste a different tab link to change it" : "Paste the link to this property's tab in the workbook"} />
            {accounts.length > 1 && <Select className="w-56" value={account || accounts[0].id} onChange={(e) => setAccount(e.target.value)} options={accounts.map((a) => ({ value: a.id, label: a.email }))} />}
            <Button size="sm" disabled={url.length < 10} onClick={() => save.mutate()} loading={save.isPending}>{link ? "Change" : "Link workbook"}</Button>
          </div>
        ) : (
          <p className="text-xs text-ink-3">Connect a Google account in <Link href="/mail" className="text-accent">Mail & Drive</Link> to link the workbook.</p>
        ))}
      </CardBody>
    </Card>
  );
}
