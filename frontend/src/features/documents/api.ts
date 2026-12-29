"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { API_URL, api, type Page } from "@/lib/api";

export const DOC_CLASSES = [
  "acquisition", "lease", "amendment", "estoppel", "snda", "debt", "loan_agreement", "tax", "insurance",
  "closing", "settlement_statement", "survey", "title", "environmental", "pca", "appraisal", "bov", "entity",
  "correspondence", "contract", "loi", "brochure", "other",
] as const;

export const DOC_CLASS_LABELS: Record<string, string> = {
  acquisition: "Acquisition",
  lease: "Lease",
  amendment: "Lease amendment",
  estoppel: "Estoppel",
  snda: "SNDA",
  debt: "Debt",
  loan_agreement: "Loan agreement",
  tax: "Tax",
  insurance: "Insurance",
  closing: "Closing",
  settlement_statement: "Settlement statement",
  survey: "Survey",
  title: "Title",
  environmental: "Environmental",
  pca: "Property condition (PCA)",
  appraisal: "Appraisal",
  bov: "BOV",
  entity: "Entity",
  correspondence: "Correspondence",
  contract: "Contract",
  dd_item: "Checklist item",
  loi: "LOI",
  brochure: "Brochure / offering memo",
  other: "Other",
};

export const LINK_TYPES = [
  "property", "person", "organization", "opportunity", "offer", "contract", "closing", "loan",
] as const;

export const LINK_TYPE_LABELS: Record<string, string> = {
  property: "Property",
  person: "Person",
  organization: "Organization",
  opportunity: "Opportunity",
  offer: "Offer",
  contract: "Contract",
  closing: "Closing",
  loan: "Loan",
};

/** Record types that have a searchable picker endpoint. */
export const PICKER_ENDPOINTS: Record<string, { endpoint: string; label: (r: Record<string, unknown>) => string }> = {
  property: { endpoint: "/properties", label: (r) => String(r.name || r.address_line || "") },
  person: { endpoint: "/people", label: (r) => String(r.full_name ?? "") },
  organization: { endpoint: "/organizations", label: (r) => String(r.name ?? "") },
  opportunity: { endpoint: "/opportunities", label: (r) => String(r.title ?? "") },
};

const RECORD_ROUTES: Record<string, string> = {
  person: "/people",
  organization: "/organizations",
  opportunity: "/pipeline",
  property: "/properties",
  closing: "/closings",
  loan: "/loans",
  loan_request: "/loans/requests",
};

export function recordHref(entityType: string, entityId: string): string | null {
  const base = RECORD_ROUTES[entityType];
  return base ? `${base}/${entityId}` : null;
}

export const VALUE_STATUSES = ["pending", "confirmed", "edited", "rejected"] as const;
export interface DocumentLink {
  id: string;
  document_id: string;
  entity_type: string;
  entity_id: string;
  label: string | null;
  created_at: string;
}

export interface DocumentRef {
  id: string;
  title: string;
  filename: string;
  version: number;
  created_at: string;
}

export interface DocumentListItem {
  id: string;
  title: string;
  doc_class: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  version: number;
  is_sensitive: boolean;
  legal_hold: boolean;
  retention_until: string | null;
  uploaded_by_id: string | null;
  uploaded_by_name: string | null;
  links: DocumentLink[];
  tags: string[];
  created_at: string;
  updated_at: string;
}

export interface DocumentDetail extends DocumentListItem {
  description: string | null;
  sha256: string;
  parent_document_id: string | null;
  is_latest: boolean;
  has_text: boolean;
  text_content: string | null;
  text_source: string | null;
  can_delete: boolean;
  delete_blocked_reason: string | null;
  duplicates: DocumentRef[];
}

export interface DocumentFacets {
  doc_class: Record<string, number>;
  sensitivity: Record<string, number>;
  linked_type: Record<string, number>;
}

export interface AccessLogEntry {
  id: string;
  action: "view" | "download" | "preview";
  occurred_at: string;
  user_id: string | null;
  user_name: string | null;
  ip_address: string | null;
}

export interface SearchHit {
  document_id: string;
  title: string;
  doc_class: string;
  filename: string;
  is_sensitive: boolean;
  matched_in: string[];
  snippet: string | null;
  links: DocumentLink[];
}

export interface DocumentsMeta {
  doc_classes: string[];
  link_types: string[];
  max_upload_mb: number;
  inline_types: string[];
}

export function docClassLabel(c?: string | null) {
  return c ? DOC_CLASS_LABELS[c] ?? c : "—";
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** Signed URLs are API-relative (`/api/v1/documents/download?token=…`); resolve against the API origin.
 *  API_URL is itself relative (`/api/v1`) unless NEXT_PUBLIC_API_URL sets an absolute one, so anchor it to this page first. */
export async function getSignedUrl(id: string, inline = false): Promise<string> {
  const res = await api.get<{ url: string; expires_at: string; inline: boolean }>(`/documents/${id}/signed-url`, { inline });
  return new URL(res.url, new URL(API_URL, window.location.origin)).toString();
}

/** Download through a short-lived signed link (attachment disposition, so the page does not navigate). */
export async function downloadDocument(id: string): Promise<void> {
  const url = await getSignedUrl(id, false);
  const a = document.createElement("a");
  a.href = url;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Open inline in a new tab. The tab is opened synchronously so popup blockers allow it. */
export async function openDocumentInTab(id: string): Promise<void> {
  const tab = window.open("about:blank", "_blank");
  try {
    const url = await getSignedUrl(id, true);
    if (tab) tab.location.href = url;
    else window.location.href = url;
  } catch (e) {
    tab?.close();
    throw e;
  }
}

export function useDocumentsMeta() {
  return useQuery({ queryKey: ["documents", "meta"], queryFn: () => api.get<DocumentsMeta>("/documents/meta"), staleTime: 5 * 60_000 });
}

export function useDocument(id: string) {
  return useQuery({ queryKey: ["documents", id], queryFn: () => api.get<DocumentDetail>(`/documents/${id}`) });
}

export function useDocumentVersions(id: string) {
  return useQuery({ queryKey: ["documents", id, "versions"], queryFn: () => api.get<DocumentListItem[]>(`/documents/${id}/versions`) });
}

export function useDocumentAccessLog(id: string, enabled = true) {
  return useQuery({ queryKey: ["documents", id, "access-log"], queryFn: () => api.get<AccessLogEntry[]>(`/documents/${id}/access-log`), enabled });
}

export function useRecordDocuments(entityType: string, entityId: string) {
  const params = { entity_type: entityType, entity_id: entityId, page_size: 100, sort: "-updated_at" };
  return useQuery({
    queryKey: ["documents", "list", "record", params],
    queryFn: () => api.get<Page<DocumentListItem>>("/documents", params),
  });
}

function useInvalidateDocs() {
  const qc = useQueryClient();
  return (id?: string) => {
    qc.invalidateQueries({ queryKey: ["documents"] });
    if (id) qc.invalidateQueries({ queryKey: ["timeline", "document", id] });
  };
}

export interface UploadInput {
  file: File;
  title?: string;
  doc_class?: string;
  description?: string;
  is_sensitive?: boolean;
  retention_until?: string;
  tags?: string;
  entity_type?: string;
  entity_id?: string;
}

export function useUploadDocument() {
  const invalidate = useInvalidateDocs();
  return useMutation({
    mutationFn: (input: UploadInput) => {
      const fd = new FormData();
      fd.append("file", input.file);
      for (const [k, v] of Object.entries(input)) {
        if (k === "file" || v === undefined || v === null || v === "") continue;
        fd.append(k, typeof v === "boolean" ? String(v) : String(v));
      }
      return api.post<DocumentDetail>("/documents", fd);
    },
    onSuccess: (d) => invalidate(d.id),
  });
}

export function useUploadVersion(id: string) {
  const invalidate = useInvalidateDocs();
  return useMutation({
    mutationFn: (file: File) => {
      const fd = new FormData();
      fd.append("file", file);
      return api.post<DocumentDetail>(`/documents/${id}/versions`, fd);
    },
    onSuccess: (d) => invalidate(d.id),
  });
}

export function useUpdateDocument(id: string) {
  const invalidate = useInvalidateDocs();
  return useMutation({
    mutationFn: (body: Partial<Pick<DocumentDetail, "title" | "description" | "doc_class" | "is_sensitive" | "retention_until" | "legal_hold" | "tags">>) =>
      api.patch<DocumentDetail>(`/documents/${id}`, body),
    onSuccess: () => invalidate(id),
  });
}

export function useDeleteDocument() {
  const invalidate = useInvalidateDocs();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/documents/${id}`),
    onSuccess: () => invalidate(),
  });
}

export function useSetDocumentText(id: string) {
  const invalidate = useInvalidateDocs();
  return useMutation({
    mutationFn: (text: string) => api.put<DocumentDetail>(`/documents/${id}/text`, { text }),
    onSuccess: () => invalidate(id),
  });
}

export function useAddLink() {
  const invalidate = useInvalidateDocs();
  return useMutation({
    mutationFn: ({ documentId, entity_type, entity_id }: { documentId: string; entity_type: string; entity_id: string }) =>
      api.post<DocumentLink>(`/documents/${documentId}/links`, { entity_type, entity_id }),
    onSuccess: (_, v) => invalidate(v.documentId),
  });
}

export function useRemoveLink() {
  const invalidate = useInvalidateDocs();
  return useMutation({
    mutationFn: ({ documentId, linkId }: { documentId: string; linkId: string }) => api.delete(`/documents/${documentId}/links/${linkId}`),
    onSuccess: (_, v) => invalidate(v.documentId),
  });
}

