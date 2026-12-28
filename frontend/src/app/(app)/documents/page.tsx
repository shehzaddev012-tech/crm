"use client";

import { useQuery } from "@tanstack/react-query";
import { Download, FileText, Link2, Mail, MoreHorizontal, Plus, Trash2, Upload } from "lucide-react";
import { Suspense, useMemo, useState } from "react";
import { toast } from "sonner";

import { DataTable, useColumnVisibility, type Column } from "@/components/data/data-table";

import { ColumnsMenu, FacetFilter, FilterChips, MoreFilters, SearchInput, Toolbar, type FilterChip, type MoreFilterField } from "@/components/data/filters";
import { EmptyState, ListCard, PageHeader } from "@/components/data/page";
import { SavedViewsMenu } from "@/components/data/saved-views";
import { TableFooter } from "@/components/data/table-footer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { Avatar } from "@/components/ui/misc";
import { PageSkeleton } from "@/components/layout/page-skeleton";
import { useListQuery } from "@/hooks/use-list-query";

import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatRelative, titleCase } from "@/lib/utils";

import { DOC_CLASSES, DOC_CLASS_LABELS, LINK_TYPE_LABELS, docClassLabel, downloadDocument, formatBytes, useDeleteDocument, type DocumentFacets, type DocumentListItem } from "@/features/documents/api";
import { LinkRecordDialog } from "@/features/documents/link-dialog";
import { ImportEmailDialog } from "@/features/outreach/import-eml";
import { DocFlags, ExtractionBadge, LinkChips } from "@/features/documents/parts";
import { UploadDocumentSheet, VersionUploadDialog } from "@/features/documents/upload-sheet";

const MORE: MoreFilterField[] = [
  { type: "select", label: "Legal hold", key: "legal_hold", options: [{ value: "true", label: "On hold" }, { value: "false", label: "Not on hold" }] },
  { type: "date-range", label: "Uploaded", minKey: "created_from", maxKey: "created_to" },
];

const CHIP_LABELS: Record<string, string> = { legal_hold: "Legal hold", created_from: "Uploaded after", created_to: "Uploaded before" };

function LibraryView() {
  const { can } = useAuth();
  const list = useListQuery<DocumentListItem>("documents", "/documents");
  const { url } = list;
  const [uploading, setUploading] = useState(false);
  const [versionOf, setVersionOf] = useState<string | null>(null);
  const [linkFor, setLinkFor] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<DocumentListItem | null>(null);
  const del = useDeleteDocument();

  const filterParams = useMemo(() => {
    const { page: _p, page_size: _s, sort: _o, tab: _t, ...rest } = url.params;
    return rest;
  }, [url.params]);

  const { data: facets } = useQuery({
    queryKey: ["documents", "facets", filterParams],
    queryFn: () => api.get<DocumentFacets>("/documents/facets", filterParams),
    placeholderData: (prev) => prev,
  });

  const download = async (id: string) => {
    try {
      await downloadDocument(id);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const columns: Column<DocumentListItem>[] = useMemo(
    () => [
      {
        id: "title",
        header: "Document",
        sortKey: "title",
        cell: (d) => (
          <div className="min-w-[220px] max-w-[360px]">
            <p className="flex items-center gap-1.5 font-medium text-ink">
              <span className="truncate">{d.title}</span>
              {d.version > 1 && <Badge tone="outline">v{d.version}</Badge>}
            </p>
            <p className="truncate text-xs text-ink-3">{d.filename}</p>
          </div>
        ),
      },
      {
        id: "class",
        header: "Class",
        sortKey: "doc_class",
        hideable: true,
        cell: (d) => (
          <span className="flex items-center gap-1 whitespace-nowrap text-ink-2">
            {docClassLabel(d.doc_class)}
          </span>
        ),
      },
      { id: "links", header: "Linked to", hideable: true, cell: (d) => <LinkChips links={d.links} /> },
      { id: "flags", header: "Controls", hideable: true, cell: (d) => <DocFlags doc={d} /> },
      {
        id: "extraction",
        header: "Extraction",
        hideable: true,
        cell: (d) => (
          <span className="flex items-center gap-1.5">
            <ExtractionBadge status={d.extraction_status} />
            {d.pending_values > 0 && <Badge tone="amber">{d.pending_values} to review</Badge>}
          </span>
        ),
      },
      { id: "size", header: "Size", sortKey: "size_bytes", align: "right", hideable: true, cell: (d) => <span className="text-ink-2">{formatBytes(d.size_bytes)}</span> },
      {
        id: "uploaded_by",
        header: "Uploaded by",
        hideable: true,
        defaultHidden: true,
        cell: (d) =>
          d.uploaded_by_name ? (
            <span className="flex items-center gap-1.5 whitespace-nowrap text-ink-2">
              <Avatar name={d.uploaded_by_name} size={20} />
              {d.uploaded_by_name}
            </span>
          ) : (
            <span className="text-ink-3">—</span>
          ),
      },
      { id: "updated", header: "Updated", sortKey: "updated_at", hideable: true, cell: (d) => <span className="whitespace-nowrap text-xs text-ink-3">{formatRelative(d.updated_at)}</span> },
      {
        id: "actions",
        header: "",
        align: "right",
        cell: (d) => (
          <div className="flex justify-end" onClick={(e) => e.stopPropagation()}>
            <Menu>
              <MenuTrigger asChild>
                <Button size="icon-sm" variant="ghost" aria-label="Document actions">
                  <MoreHorizontal />
                </Button>
              </MenuTrigger>
              <MenuContent>
                <MenuItem icon={<Download />} onSelect={() => download(d.id)}>
                  Download
                </MenuItem>
                {can("documents", "edit") && (
                  <>
                    <MenuItem icon={<Upload />} onSelect={() => setVersionOf(d.id)}>
                      Upload new version
                    </MenuItem>
                    <MenuItem icon={<Link2 />} onSelect={() => setLinkFor(d.id)}>
                      Link to record
                    </MenuItem>
                  </>
                )}
                {can("documents", "delete") && (
                  <>
                    <MenuSeparator />
                    <MenuItem icon={<Trash2 />} destructive disabled={d.legal_hold} onSelect={() => setDeleting(d)}>
                      {d.legal_hold ? "On legal hold" : "Delete"}
                    </MenuItem>
                  </>
                )}
              </MenuContent>
            </Menu>
          </div>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [can],
  );
  const cols = useColumnVisibility("documents", columns);

  const chips: FilterChip[] = Object.entries(CHIP_LABELS)
    .filter(([k]) => url.get(k))
    .map(([k, label]) => ({
      key: k,
      label,
      value: k === "legal_hold" ? (url.get(k) === "true" ? "On hold" : "Not on hold") : url.get(k)!,
      onRemove: () => url.set({ [k]: null }),
    }));
  const facetChip = (key: string, label: string, fmt: (v: string) => string) => {
    const values = url.getAll(key);
    if (values.length) chips.unshift({ key, label, value: values.map(fmt).join(", "), onRemove: () => url.set({ [key]: null }) });
  };
  facetChip("doc_class", "Class", (v) => DOC_CLASS_LABELS[v] ?? v);
  facetChip("sensitivity", "Sensitivity", titleCase);
  facetChip("linked_type", "Linked to", (v) => LINK_TYPE_LABELS[v] ?? v);

  const filtered = chips.length > 0 || !!url.get("q");

  const confirmDelete = () =>
    deleting &&
    del.mutate(deleting.id, {
      onSuccess: () => {
        toast.success("Document deleted");
        setDeleting(null);
      },
      onError: (e) => toast.error(errorMessage(e)),
    });

  return (
    <>
      <ListCard
        toolbar={
          <div className="space-y-2.5">
            <Toolbar
              right={
                <>
                  <SavedViewsMenu module="documents" />
                  <ColumnsMenu columns={columns} hidden={cols.hidden} onToggle={cols.toggle} onReset={cols.reset} />
                  {can("documents", "create") && (
                    <Button variant="primary" onClick={() => setUploading(true)}>
                      <Plus /> Upload
                    </Button>
                  )}
                </>
              }
            >
              <SearchInput value={url.get("q") ?? ""} onChange={(q) => url.set({ q })} placeholder="Search title, file name, description…" />
              <FacetFilter
                label="Class"
                searchable
                options={DOC_CLASSES.map((c) => ({ value: c, label: DOC_CLASS_LABELS[c], count: facets?.doc_class[c] ?? 0 }))}
                selected={url.getAll("doc_class")}
                onChange={(v) => url.set({ doc_class: v })}
              />
              <FacetFilter
                label="Linked to"
                options={Object.entries(facets?.linked_type ?? {}).map(([v, c]) => ({ value: v, label: LINK_TYPE_LABELS[v] ?? titleCase(v), count: c }))}
                selected={url.getAll("linked_type")}
                onChange={(v) => url.set({ linked_type: v })}
              />
              {can("documents", "view_sensitive") && (
                <FacetFilter
                  label="Sensitivity"
                  options={[
                    { value: "sensitive", label: "Sensitive", count: facets?.sensitivity.sensitive ?? 0 },
                    { value: "standard", label: "Standard", count: facets?.sensitivity.standard ?? 0 },
                  ]}
                  selected={url.getAll("sensitivity")}
                  onChange={(v) => url.set({ sensitivity: v })}
                />
              )}
              <MoreFilters fields={MORE} values={url.params} onApply={(v) => url.set(v)} />
            </Toolbar>
            <FilterChips chips={chips} onClear={() => url.replaceAll({ q: url.get("q"), sort: url.get("sort") })} />
          </div>
        }
        footer={
          <TableFooter
            page={list.page}
            pageSize={list.pageSize}
            total={list.data?.total ?? 0}
            onPage={(page) => url.set({ page }, { resetPage: false })}
            onPageSize={(size) => url.set({ page_size: size })}
          />
        }
      >
        <DataTable
          columns={columns}
          data={list.data?.items}
          loading={list.isLoading}
          fetching={list.isFetching}
          sort={url.get("sort")}
          onSortChange={(sort) => url.set({ sort })}
          rowHref={(d) => `/documents/${d.id}`}
          hidden={cols.hidden}
          empty={
            <EmptyState
              icon={<FileText />}
              title={filtered ? "No documents match these filters" : "No documents yet"}
              description={filtered ? "Try removing a filter or broadening your search." : "Upload leases, contracts, reports and correspondence to keep them with their records."}
              action={
                can("documents", "create") && !filtered ? (
                  <Button variant="primary" onClick={() => setUploading(true)}>
                    <Plus /> Upload
                  </Button>
                ) : undefined
              }
            />
          }
        />
      </ListCard>

      <UploadDocumentSheet open={uploading} onOpenChange={setUploading} />
      {versionOf && <VersionUploadDialog documentId={versionOf} open onOpenChange={(o) => !o && setVersionOf(null)} />}
      {linkFor && <LinkRecordDialog documentId={linkFor} open onOpenChange={(o) => !o && setLinkFor(null)} />}
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Delete this document version?"
        description={
          deleting
            ? `${deleting.title} v${deleting.version} will be removed from lists. The audit and access history are kept. Documents under retention or legal hold cannot be deleted.`
            : undefined
        }
        confirmLabel="Delete"
        destructive
        loading={del.isPending}
        onConfirm={confirmDelete}
      />
    </>
  );
}

function DocumentsView() {
  const { can } = useAuth();
  const [importing, setImporting] = useState(false);
  return (
    <>
      <PageHeader
        title="Documents"
        description="Contracts, reports, emails and other files, each linked to its property, deal or person."
        actions={
          can("outreach", "create") && can("documents", "create") ? (
            <Button onClick={() => setImporting(true)}>
              <Mail /> Import email (.eml)
            </Button>
          ) : undefined
        }
      />
      {importing && <ImportEmailDialog open onOpenChange={setImporting} />}
      <LibraryView />
    </>
  );
}

export default function DocumentsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <DocumentsView />
    </Suspense>
  );
}
