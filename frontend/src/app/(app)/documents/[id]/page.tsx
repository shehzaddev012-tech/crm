"use client";

import { useQuery } from "@tanstack/react-query";
import { Download, ExternalLink, FileText, Link2, Lock, LockOpen, MoreHorizontal, Pencil, Plus, Trash2, Unlink, Upload } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { toast } from "sonner";

import { DataTable, type Column } from "@/components/data/data-table";
import { EmptyState, FieldGrid, FieldItem, PageHeader } from "@/components/data/page";
import { RecordTimeline } from "@/components/data/timeline";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { MatchCard } from "@/features/documents/match-card";
import { ConfirmDialog, Dialog, Sheet } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { Avatar, Checkbox, Skeleton, Spinner, TabList, TabPanel, Tabs } from "@/components/ui/misc";
import { PageSkeleton } from "@/components/layout/page-skeleton";
import { useUrlState } from "@/hooks/use-url-state";
import { errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDate, formatDateTime, formatRelative, titleCase } from "@/lib/utils";

import {
  DOC_CLASSES,
  DOC_CLASS_LABELS,
  LINK_TYPE_LABELS,
  docClassLabel,
  downloadDocument,
  formatBytes,
  getSignedUrl,
  openDocumentInTab,
  recordHref,
  useDeleteDocument,
  useDocument,
  useDocumentAccessLog,
  useDocumentsMeta,
  useDocumentVersions,
  useRemoveLink,
  useSetDocumentText,
  useUpdateDocument,
  type AccessLogEntry,
  type DocumentDetail,
  type DocumentListItem,
} from "@/features/documents/api";
import { LinkRecordDialog } from "@/features/documents/link-dialog";
import { DocFlags, linkLabel } from "@/features/documents/parts";
import { VersionUploadDialog } from "@/features/documents/upload-sheet";

/* ------------------------------------------------------------------ preview */

function Preview({ doc }: { doc: DocumentDetail }) {
  const { data: meta } = useDocumentsMeta();
  const inlineable = !!meta?.inline_types.includes(doc.mime_type);
  const { data: src, isLoading, error } = useQuery({
    queryKey: ["documents", doc.id, "preview-url", doc.version],
    queryFn: () => getSignedUrl(doc.id, true),
    enabled: inlineable,
    staleTime: 8 * 60_000,
    refetchInterval: 8 * 60_000,
  });

  if (!meta) return <Skeleton className="h-[480px] w-full" />;
  if (!inlineable) {
    return (
      <EmptyState
        icon={<FileText />}
        title="No inline preview for this file type"
        description={`${doc.mime_type} files open through a download link.`}
        action={
          <Button onClick={() => downloadDocument(doc.id).catch((e) => toast.error(errorMessage(e)))}>
            <Download /> Download
          </Button>
        }
      />
    );
  }
  if (isLoading || !src) {
    return error ? <EmptyState title="Preview unavailable" description={errorMessage(error)} /> : (
      <div className="flex h-[480px] items-center justify-center">
        <Spinner />
      </div>
    );
  }
  if (doc.mime_type.startsWith("image/")) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt={doc.title} className="mx-auto max-h-[720px] max-w-full object-contain" />;
  }
  return <iframe src={src} title={doc.title} className="h-[720px] w-full rounded-b-lg bg-surface" />;
}

/* ------------------------------------------------------------------ metadata sheet */

function MetadataSheet({ doc, open, onOpenChange }: { doc: DocumentDetail; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { can } = useAuth();
  const save = useUpdateDocument(doc.id);
  const [title, setTitle] = useState(doc.title);
  const [docClass, setDocClass] = useState(doc.doc_class);
  const [description, setDescription] = useState(doc.description ?? "");
  const [tags, setTags] = useState(doc.tags.join(", "));
  const [retention, setRetention] = useState(doc.retention_until ?? "");
  const [sensitive, setSensitive] = useState(doc.is_sensitive);

  useEffect(() => {
    if (open) {
      setTitle(doc.title);
      setDocClass(doc.doc_class);
      setDescription(doc.description ?? "");
      setTags(doc.tags.join(", "));
      setRetention(doc.retention_until ?? "");
      setSensitive(doc.is_sensitive);
    }
    // Reset only when the sheet opens, so background refetches do not discard edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const submit = () =>
    save.mutate(
      {
        title: title.trim(),
        doc_class: docClass,
        description: description.trim() || null,
        tags: tags.split(",").map((t) => t.trim()).filter(Boolean),
        retention_until: retention || null,
        ...(can("documents", "view_sensitive") ? { is_sensitive: sensitive } : {}),
      },
      {
        onSuccess: () => {
          toast.success("Document updated");
          onOpenChange(false);
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    );

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="Edit document details"
      description="Changes apply to every version of this document."
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" disabled={!title.trim()} loading={save.isPending} onClick={submit}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Title" required>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} />
        </Field>
        <Field label="Document class">
          <Select value={docClass} onChange={(e) => setDocClass(e.target.value)} options={DOC_CLASSES.map((c) => ({ value: c, label: DOC_CLASS_LABELS[c] }))} />
        </Field>
        <Field label="Description">
          <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} />
        </Field>
        <Field label="Tags" hint="Comma separated.">
          <Input value={tags} onChange={(e) => setTags(e.target.value)} />
        </Field>
        <Field label="Retain until" hint={can("documents", "approve") ? "Deletion is blocked before this date." : "Shortening or clearing retention requires approval permission."}>
          <Input type="date" value={retention} onChange={(e) => setRetention(e.target.value)} />
        </Field>
        {can("documents", "view_sensitive") && (
          <label className="flex items-start gap-2 text-sm text-ink">
            <Checkbox checked={sensitive} onChange={setSensitive} label="Sensitive" className="mt-0.5" />
            <span>
              Sensitive document
              <span className="block text-xs text-ink-3">Only users with sensitive-document access can see it.</span>
            </span>
          </label>
        )}
      </div>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ text */

function TextCard({ doc }: { doc: DocumentDetail }) {
  const { can } = useAuth();
  const setText = useSetDocumentText(doc.id);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");

  return (
    <Card>
      <CardHeader
        title="Document text"
        description={
          doc.has_text
            ? `Source: ${doc.text_source === "file" ? "read from the file" : doc.text_source === "manual" ? "entered manually" : doc.text_source ?? "unknown"}. Used for search and for matching the file to a deal.`
            : "No text stored. Paste the document text to enable content search."
        }
        actions={
          can("documents", "edit") && (
            <Button
              size="sm"
              onClick={() => {
                setDraft(doc.text_content ?? "");
                setEditing(true);
              }}
            >
              <Pencil /> {doc.has_text ? "Edit text" : "Add text"}
            </Button>
          )
        }
      />
      {doc.has_text && (
        <CardBody>
          <pre className="max-h-80 overflow-auto whitespace-pre-wrap font-mono text-xs text-ink-2 scrollbar-thin">{doc.text_content}</pre>
        </CardBody>
      )}
      <Dialog
        open={editing}
        onOpenChange={setEditing}
        title="Document text"
        description="Paste the text of the document so it can be searched."
        className="max-w-3xl"
        footer={
          <>
            <Button onClick={() => setEditing(false)}>Cancel</Button>
            <Button
              variant="primary"
              loading={setText.isPending}
              onClick={() =>
                setText.mutate(draft, {
                  onSuccess: () => {
                    toast.success("Text saved");
                    setEditing(false);
                  },
                  onError: (e) => toast.error(errorMessage(e)),
                })
              }
            >
              Save text
            </Button>
          </>
        }
      >
        <Textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={18} className="font-mono text-xs" />
      </Dialog>
    </Card>
  );
}

/* ------------------------------------------------------------------ tabs */

function VersionsTab({ id }: { id: string }) {
  const { data, isLoading } = useDocumentVersions(id);
  const columns: Column<DocumentListItem>[] = [
    {
      id: "version",
      header: "Version",
      cell: (v) => (
        <span className="flex items-center gap-1.5 font-medium">
          v{v.version}
          {v.id === id && <Badge tone="blue">Viewing</Badge>}
        </span>
      ),
    },
    { id: "file", header: "File", cell: (v) => <span className="block max-w-[280px] truncate text-ink-2">{v.filename}</span> },
    { id: "size", header: "Size", align: "right", cell: (v) => formatBytes(v.size_bytes) },
    {
      id: "by",
      header: "Uploaded by",
      cell: (v) =>
        v.uploaded_by_name ? (
          <span className="flex items-center gap-1.5 whitespace-nowrap text-ink-2">
            <Avatar name={v.uploaded_by_name} size={20} /> {v.uploaded_by_name}
          </span>
        ) : (
          "—"
        ),
    },
    { id: "at", header: "Uploaded", cell: (v) => <span className="whitespace-nowrap text-xs text-ink-3">{formatDateTime(v.created_at)}</span> },
    {
      id: "dl",
      header: "",
      align: "right",
      cell: (v) => (
        <Button size="xs" variant="ghost" onClick={() => downloadDocument(v.id).catch((e) => toast.error(errorMessage(e)))}>
          <Download className="!size-3.5" /> Download
        </Button>
      ),
    },
  ];
  return (
    <Card className="overflow-hidden">
      <DataTable columns={columns} data={data} loading={isLoading} dense rowHref={(v) => `/documents/${v.id}`} empty={<EmptyState title="No versions" />} />
    </Card>
  );
}

function LinksTab({ doc }: { doc: DocumentDetail }) {
  const { can } = useAuth();
  const remove = useRemoveLink();
  const [linking, setLinking] = useState(false);
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm text-ink-2">Records this document belongs to. Links apply to every version.</p>
        {can("documents", "edit") && (
          <Button size="sm" onClick={() => setLinking(true)}>
            <Link2 /> Link to record
          </Button>
        )}
      </div>
      <Card>
        {doc.links.length === 0 ? (
          <EmptyState icon={<Link2 />} title="Not linked to any record" description="Link this document to a property, contact, opportunity or other record." />
        ) : (
          <ul className="divide-y divide-line">
            {doc.links.map((l) => {
              const href = recordHref(l.entity_type, l.entity_id);
              return (
                <li key={l.id} className="flex items-center gap-3 px-4 py-2.5">
                  <Badge tone="outline">{LINK_TYPE_LABELS[l.entity_type] ?? titleCase(l.entity_type)}</Badge>
                  {href ? (
                    <Link href={href} className="min-w-0 flex-1 truncate text-sm text-ink hover:underline">
                      {linkLabel(l)}
                    </Link>
                  ) : (
                    <span className="min-w-0 flex-1 truncate text-sm text-ink">{linkLabel(l)}</span>
                  )}
                  <span className="text-xs text-ink-3">{formatRelative(l.created_at)}</span>
                  {can("documents", "edit") && (
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label="Unlink"
                      onClick={() =>
                        remove.mutate(
                          { documentId: doc.id, linkId: l.id },
                          { onSuccess: () => toast.success("Unlinked"), onError: (e) => toast.error(errorMessage(e)) },
                        )
                      }
                    >
                      <Unlink />
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      <LinkRecordDialog documentId={doc.id} open={linking} onOpenChange={setLinking} />
    </div>
  );
}

function AccessTab({ id }: { id: string }) {
  const { data, isLoading } = useDocumentAccessLog(id);
  const columns: Column<AccessLogEntry>[] = [
    { id: "action", header: "Access", cell: (a) => <Badge tone={a.action === "download" ? "blue" : a.action === "preview" ? "sky" : "neutral"}>{titleCase(a.action)}</Badge> },
    {
      id: "user",
      header: "User",
      cell: (a) =>
        a.user_name ? (
          <span className="flex items-center gap-1.5 text-ink-2">
            <Avatar name={a.user_name} size={20} /> {a.user_name}
          </span>
        ) : (
          <span className="text-ink-3">Signed link</span>
        ),
    },
    { id: "ip", header: "IP address", cell: (a) => <span className="font-mono text-xs text-ink-3">{a.ip_address ?? "—"}</span> },
    { id: "at", header: "When", cell: (a) => <span className="whitespace-nowrap text-xs text-ink-2">{formatDateTime(a.occurred_at)}</span> },
  ];
  return (
    <Card className="overflow-hidden">
      <DataTable columns={columns} data={data} loading={isLoading} dense empty={<EmptyState title="No access recorded yet" />} />
    </Card>
  );
}

/* ------------------------------------------------------------------ page */

function DocumentDetailView({ id }: { id: string }) {
  const router = useRouter();
  const url = useUrlState();
  const { can } = useAuth();
  const { data: doc, isLoading, error } = useDocument(id);
  const update = useUpdateDocument(id);
  const del = useDeleteDocument();
  const [editing, setEditing] = useState(false);
  const [versioning, setVersioning] = useState(false);
  const [linking, setLinking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [holdOpen, setHoldOpen] = useState(false);
  const tab = url.get("tab") ?? "overview";

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-7 w-80" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }
  if (error || !doc) {
    return <EmptyState title="Document not available" description={errorMessage(error)} action={<Link href="/documents"><Button>Back to documents</Button></Link>} />;
  }

  const toggleHold = () =>
    update.mutate(
      { legal_hold: !doc.legal_hold },
      {
        onSuccess: () => {
          toast.success(doc.legal_hold ? "Legal hold released" : "Legal hold placed");
          setHoldOpen(false);
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    );

  const remove = () =>
    del.mutate(doc.id, {
      onSuccess: () => {
        toast.success("Document deleted");
        router.replace("/documents");
      },
      onError: (e) => toast.error(errorMessage(e)),
    });

  const canEdit = can("documents", "edit");
  const canRelease = can("documents", "approve");

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "Documents", href: "/documents" }, { label: doc.title }]}
        title={doc.title}
        description={`${doc.filename} · ${formatBytes(doc.size_bytes)} · uploaded ${formatRelative(doc.created_at)}${doc.uploaded_by_name ? ` by ${doc.uploaded_by_name}` : ""}`}
        meta={
          <>
            <Badge tone="outline">
              {docClassLabel(doc.doc_class)}
            </Badge>
            <Badge tone={doc.is_latest ? "neutral" : "amber"}>v{doc.version}{doc.is_latest ? "" : " · superseded"}</Badge>
            <DocFlags doc={doc} />
            {!doc.is_latest && (
              <Link href={`/documents/${doc.parent_document_id ?? doc.id}?tab=versions`} className="text-xs text-accent hover:underline">
                View versions
              </Link>
            )}
          </>
        }
        actions={
          <>
            <Button onClick={() => openDocumentInTab(doc.id).catch((e) => toast.error(errorMessage(e)))}>
              <ExternalLink /> Open
            </Button>
            <Button onClick={() => downloadDocument(doc.id).catch((e) => toast.error(errorMessage(e)))}>
              <Download /> Download
            </Button>
            {canEdit && (
              <Button variant="primary" onClick={() => setEditing(true)}>
                <Pencil /> Edit
              </Button>
            )}
            {(canEdit || can("documents", "delete")) && (
              <Menu>
                <MenuTrigger asChild>
                  <Button size="icon" aria-label="More actions">
                    <MoreHorizontal />
                  </Button>
                </MenuTrigger>
                <MenuContent width={220}>
                  {canEdit && (
                    <>
                      <MenuItem icon={<Upload />} onSelect={() => setVersioning(true)}>
                        Upload new version
                      </MenuItem>
                      <MenuItem icon={<Link2 />} onSelect={() => setLinking(true)}>
                        Link to record
                      </MenuItem>
                      <MenuSeparator />
                      {doc.legal_hold ? (
                        <MenuItem icon={<LockOpen />} disabled={!canRelease} onSelect={() => setHoldOpen(true)}>
                          {canRelease ? "Release legal hold" : "Release requires approval"}
                        </MenuItem>
                      ) : (
                        <MenuItem icon={<Lock />} onSelect={() => setHoldOpen(true)}>
                          Place legal hold
                        </MenuItem>
                      )}
                    </>
                  )}
                  {can("documents", "delete") && (
                    <>
                      <MenuSeparator />
                      <MenuItem icon={<Trash2 />} destructive disabled={!doc.can_delete} onSelect={() => setDeleting(true)}>
                        {doc.delete_blocked_reason ?? "Delete version"}
                      </MenuItem>
                    </>
                  )}
                </MenuContent>
              </Menu>
            )}
          </>
        }
      />

      {doc.duplicates.length > 0 && (
        <div className="mb-4 rounded-md border border-caution/40 bg-caution-soft/40 px-3 py-2 text-sm text-ink-2">
          Identical file content also stored as{" "}
          {doc.duplicates.map((d, i) => (
            <span key={d.id}>
              {i > 0 && ", "}
              <Link href={`/documents/${d.id}`} className="font-medium text-ink hover:underline">
                {d.title} (v{d.version})
              </Link>
            </span>
          ))}
          .
        </div>
      )}

      <Tabs value={tab} onValueChange={(v) => url.set({ tab: v === "overview" ? null : v })}>
        <TabList
          className="mb-5"
          tabs={[
            { value: "overview", label: "Overview" },
            { value: "versions", label: "Versions" },
            { value: "links", label: "Links", count: doc.links.length },
            { value: "access", label: "Access log" },
            { value: "activity", label: "Activity" },
          ]}
        />
        <TabPanel value="overview">
          <div className="grid gap-5 lg:grid-cols-3">
            <div className="space-y-5 lg:col-span-2">
              <Card className="overflow-hidden">
                <CardHeader title="Preview" description="Opened through a short-lived signed link. Each preview is recorded in the access log." />
                <Preview doc={doc} />
              </Card>
              <TextCard doc={doc} />
            </div>
            <div className="space-y-5">
              <MatchCard documentId={doc.id} />
              <Card>
                <CardHeader title="Details" />
                <CardBody>
                  <FieldGrid cols={1}>
                    <FieldItem label="Class">
                      {docClassLabel(doc.doc_class)}
                    </FieldItem>
                    <FieldItem label="Description">{doc.description}</FieldItem>
                    <FieldItem label="Tags">
                      {doc.tags.length ? (
                        <span className="flex flex-wrap gap-1">
                          {doc.tags.map((t) => (
                            <Badge key={t}>{t}</Badge>
                          ))}
                        </span>
                      ) : null}
                    </FieldItem>
                    <FieldItem label="File type">{doc.mime_type}</FieldItem>
                    <FieldItem label="SHA-256">
                      <span className="font-mono text-xs">{doc.sha256.slice(0, 24)}…</span>
                    </FieldItem>
                  </FieldGrid>
                </CardBody>
              </Card>
              <Card>
                <CardHeader title="Retention & access" />
                <CardBody>
                  <FieldGrid cols={1}>
                    <FieldItem label="Retain until">{doc.retention_until ? formatDate(doc.retention_until) : null}</FieldItem>
                    <FieldItem label="Legal hold">{doc.legal_hold ? "On hold — cannot be deleted" : "None"}</FieldItem>
                    <FieldItem label="Sensitivity">{doc.is_sensitive ? "Sensitive — restricted access" : "Standard"}</FieldItem>
                    <FieldItem label="Deletion">{doc.delete_blocked_reason ?? "Allowed"}</FieldItem>
                  </FieldGrid>
                </CardBody>
              </Card>
              <Card>
                <CardHeader
                  title="Linked records"
                  actions={
                    canEdit && (
                      <Button size="xs" variant="ghost" onClick={() => setLinking(true)}>
                        <Plus className="!size-3.5" /> Link
                      </Button>
                    )
                  }
                />
                <CardBody>
                  {doc.links.length ? (
                    <ul className="space-y-1.5">
                      {doc.links.map((l) => {
                        const href = recordHref(l.entity_type, l.entity_id);
                        return (
                          <li key={l.id} className="flex items-center gap-2 text-sm">
                            <span className="w-24 shrink-0 text-xs text-ink-3">{LINK_TYPE_LABELS[l.entity_type] ?? titleCase(l.entity_type)}</span>
                            {href ? (
                              <Link href={href} className="truncate text-ink hover:underline">
                                {linkLabel(l)}
                              </Link>
                            ) : (
                              <span className="truncate text-ink">{linkLabel(l)}</span>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="text-sm text-ink-3">Not linked to any record.</p>
                  )}
                </CardBody>
              </Card>
            </div>
          </div>
        </TabPanel>
        <TabPanel value="versions">
          <div className="space-y-3">
            {canEdit && (
              <div className="flex justify-end">
                <Button size="sm" onClick={() => setVersioning(true)}>
                  <Upload /> Upload new version
                </Button>
              </div>
            )}
            <VersionsTab id={doc.id} />
          </div>
        </TabPanel>
        <TabPanel value="links">
          <LinksTab doc={doc} />
        </TabPanel>
        <TabPanel value="access">
          <AccessTab id={doc.id} />
        </TabPanel>
        <TabPanel value="activity">
          <Card>
            <CardBody>
              <RecordTimeline entityType="document" entityId={doc.id} />
            </CardBody>
          </Card>
        </TabPanel>
      </Tabs>

      <MetadataSheet doc={doc} open={editing} onOpenChange={setEditing} />
      <VersionUploadDialog documentId={doc.id} open={versioning} onOpenChange={setVersioning} onUploaded={(d) => router.push(`/documents/${d.id}`)} />
      <LinkRecordDialog documentId={doc.id} open={linking} onOpenChange={setLinking} />
      <ConfirmDialog
        open={holdOpen}
        onOpenChange={setHoldOpen}
        title={doc.legal_hold ? "Release legal hold?" : "Place legal hold?"}
        description={
          doc.legal_hold
            ? "The document can be deleted again once its retention period has passed."
            : "Every version of this document is protected from deletion until the hold is released by an approver."
        }
        confirmLabel={doc.legal_hold ? "Release hold" : "Place hold"}
        loading={update.isPending}
        onConfirm={toggleHold}
      />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete this version?"
        description="It is removed from lists; the previous version becomes current. Audit and access history are kept."
        confirmLabel="Delete"
        destructive
        loading={del.isPending}
        onConfirm={remove}
      />
    </>
  );
}

export default function DocumentPage({ params }: { params: { id: string } }) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <DocumentDetailView id={params.id} />
    </Suspense>
  );
}
