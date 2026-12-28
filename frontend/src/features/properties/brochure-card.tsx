"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FileText, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Select } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDateTime } from "@/lib/utils";

import { openDocumentInTab, useRecordDocuments, useUploadDocument } from "@/features/documents/api";
import type { Property } from "./api";

/** The property's brochure: choose a file from its documents (or upload one), then approve it before it goes out. */
export function BrochureCard({ p }: { p: Property }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const docs = useRecordDocuments("property", p.id);
  const upload = useUploadDocument();
  const fileRef = useRef<HTMLInputElement>(null);
  const [choosing, setChoosing] = useState(false);
  const refresh = (next: Property) => {
    qc.setQueryData(["properties", p.id], next);
    qc.invalidateQueries({ queryKey: ["properties"] });
    qc.invalidateQueries({ queryKey: ["timeline", "property", p.id] });
  };
  const act = useMutation({
    mutationFn: (a: { kind: "set"; id: string } | { kind: "remove" } | { kind: "approve" }) =>
      a.kind === "set"
        ? api.put<Property>(`/properties/${p.id}/brochure`, { document_id: a.id })
        : a.kind === "remove"
          ? api.delete<Property>(`/properties/${p.id}/brochure`)
          : api.post<Property>(`/properties/${p.id}/brochure/approve`, {}),
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });

  const onFile = (file?: File) => {
    if (!file) return;
    upload.mutate(
      { file, title: `${p.name || p.address_line} brochure`, doc_class: "brochure", entity_type: "property", entity_id: p.id, auto_extract: false } as never,
      {
        onSuccess: (d) => act.mutate({ kind: "set", id: d.id }, { onSuccess: () => toast.success("Brochure uploaded. It needs approval before it goes out.") }),
        onError: (e) => toast.error(errorMessage(e)),
      },
    );
  };

  const editable = can("properties", "edit");
  const items = docs.data?.items ?? [];
  return (
    <Card>
      <CardHeader
        title="Brochure"
        actions={p.brochure_document_id ? <Badge tone={p.brochure_approved_at ? "green" : "amber"}>{p.brochure_approved_at ? "Approved" : "Waiting for approval"}</Badge> : undefined}
      />
      <CardBody className="space-y-3 text-sm">
        {p.brochure_document_id ? (
          <>
            <button onClick={() => openDocumentInTab(p.brochure_document_id!)} className="flex items-center gap-2 text-left font-medium text-ink hover:text-accent">
              <FileText className="size-4 shrink-0 text-ink-3" /> {p.brochure_title ?? "Brochure"}
            </button>
            {p.brochure_approved_at ? (
              <p className="text-xs text-ink-3">Approved by {p.brochure_approved_by_name ?? "someone"} on {formatDateTime(p.brochure_approved_at)}</p>
            ) : (
              <p className="text-xs text-ink-3">Not approved yet. Don&apos;t send it, and the listing can&apos;t go active, until it is.</p>
            )}
            <div className="flex flex-wrap gap-2">
              {!p.brochure_approved_at && can("properties", "approve") && (
                <Button size="sm" variant="primary" loading={act.isPending} onClick={() => act.mutate({ kind: "approve" }, { onSuccess: () => toast.success("Brochure approved") })}>
                  Approve
                </Button>
              )}
              {editable && <Button size="sm" onClick={() => setChoosing((c) => !c)}>Replace</Button>}
              {editable && p.listing_status !== "active" && (
                <Button size="sm" variant="ghost" onClick={() => act.mutate({ kind: "remove" })}>Remove</Button>
              )}
            </div>
          </>
        ) : (
          <p className="text-ink-3">No brochure yet.</p>
        )}
        {editable && (!p.brochure_document_id || choosing) && (
          <div className="space-y-2 border-t border-line pt-3">
            {items.length > 0 && (
              <Select
                value=""
                placeholder="Choose from this property's files"
                options={items.filter((d) => d.id !== p.brochure_document_id).map((d) => ({ value: d.id, label: d.title || d.filename }))}
                onChange={(e) => e.target.value && act.mutate({ kind: "set", id: e.target.value }, { onSuccess: () => setChoosing(false) })}
              />
            )}
            <Button size="sm" loading={upload.isPending} onClick={() => fileRef.current?.click()}>
              <Upload className="size-3.5" /> Upload a brochure
            </Button>
            <input ref={fileRef} type="file" accept=".pdf,.doc,.docx,.ppt,.pptx" className="hidden" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ""; setChoosing(false); }} />
          </div>
        )}
      </CardBody>
    </Card>
  );
}
