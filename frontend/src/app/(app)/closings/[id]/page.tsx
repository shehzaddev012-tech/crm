"use client";

import { AlertTriangle, CheckCircle2, ChevronLeft, Pencil, RefreshCw } from "lucide-react";
import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { toast } from "sonner";

import { UserPicker } from "@/components/data/entity-picker";
import { EmptyState } from "@/components/data/page";
import { RecordTimeline } from "@/components/data/timeline";
import { RecordInteractions } from "@/features/outreach/record-interactions";
import { RecordDocuments } from "@/features/documents/record-documents";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { ConfirmDialog, Dialog, Sheet } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Skeleton, TabList, TabPanel, Tabs } from "@/components/ui/misc";
import { PageSkeleton } from "@/components/layout/page-skeleton";
import { useUrlState } from "@/hooks/use-url-state";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatCurrency, formatDate, isOverdue, toNumber } from "@/lib/utils";

import { useClosing, useClosingMutation, type Closing } from "@/features/closing/api";

function EditSheet({ c, open, onOpenChange }: { c: Closing; open: boolean; onOpenChange: (v: boolean) => void }) {
  const [scheduled, setScheduled] = useState("");
  const [notes, setNotes] = useState("");
  const [coordinator, setCoordinator] = useState<string | null>(null);
  const save = useClosingMutation(c.id, (body: unknown) => api.patch<Closing>(`/closings/${c.id}`, body));
  const frozen = c.status !== "open";

  useEffect(() => {
    if (open) {
      setScheduled(c.scheduled_closing_on ?? "");
      setNotes(c.notes ?? "");
      setCoordinator(c.coordinator_id);
    }
  }, [open, c]);

  const submit = () => {
    const body = frozen ? { notes: notes || null } : { scheduled_closing_on: scheduled || null, notes: notes || null, coordinator_id: coordinator };
    save.mutate(body, { onSuccess: () => { toast.success("Closing updated"); onOpenChange(false); }, onError: (e) => toast.error(errorMessage(e)) });
  };

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="Edit closing"
      description={frozen ? "Completed closings are frozen; only notes can change." : undefined}
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} onClick={submit}>Save</Button>
        </>
      }
    >
      <div className="space-y-4">
        {!frozen && (
          <>
            <Field label="Scheduled closing date"><Input type="date" value={scheduled} onChange={(e) => setScheduled(e.target.value)} /></Field>
            <Field label="Closing coordinator"><UserPicker value={coordinator} onChange={setCoordinator} /></Field>
          </>
        )}
        <Field label="Notes"><Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      </div>
    </Sheet>
  );
}

function CompleteDialog({ c, open, onOpenChange }: { c: Closing; open: boolean; onOpenChange: (v: boolean) => void }) {
  const [closedOn, setClosedOn] = useState("");
  const [price, setPrice] = useState("");
  const [note, setNote] = useState("");
  const complete = useClosingMutation(c.id, (body: unknown) => api.post<Closing>(`/closings/${c.id}/complete`, body));
  useEffect(() => {
    if (open) {
      setClosedOn(c.scheduled_closing_on ?? new Date().toISOString().slice(0, 10));
      setNote("");
      setPrice(c.purchase_price?.toString() ?? "");
    }
  }, [open, c]);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Complete closing"
      description="The property moves to Closed properties. You can reopen it later."
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!closedOn || !toNumber(price)}
            loading={complete.isPending}
            onClick={() =>
              complete.mutate(
                { closed_on: closedOn, purchase_price: toNumber(price), note: note || null },
                {
                  onSuccess: (r) => {
                    toast.success(r.asset_pending ? "Closed. Asset record still pending." : "Property closed");
                    onOpenChange(false);
                  },
                  onError: (e) => toast.error(errorMessage(e)),
                },
              )
            }
          >
            <CheckCircle2 /> Complete closing
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Closed on" required><Input type="date" value={closedOn} onChange={(e) => setClosedOn(e.target.value)} /></Field>
        <Field label="Final purchase price ($)" required><Input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
        <Field label="Note"><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
    </Dialog>
  );
}

function ClosingDetail({ id }: { id: string }) {
  const url = useUrlState();
  const { can } = useAuth();
  const { data: c, isLoading, error } = useClosing(id);
  const [editing, setEditing] = useState(false);
  const [completing, setCompleting] = useState(false);
  const retry = useClosingMutation(id, () => api.post<Closing>(`/closings/${id}/retry-asset`));
  const reopen = useClosingMutation(id, () => api.post<Closing>(`/closings/${id}/reopen`));
  const [reopening, setReopening] = useState(false);
  const tab = url.get("tab") ?? "documents";
  const setTab = (v: string) => url.set({ tab: v === "documents" ? null : v });

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-7 w-80" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (error || !c) {
    return <EmptyState title="Closing not found" description={errorMessage(error)} action={<Link href="/closings"><Button>Back to closings</Button></Link>} />;
  }

  const title = c.opportunity_title ?? "Closing";

  return (
    <>
      <Link href="/closings" className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-ink-2 hover:text-ink">
        <ChevronLeft className="size-4" /> Back to Closed properties
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={c.status} />
            {c.asset_pending && <Badge tone="amber">Asset pending</Badge>}
          </div>
          <h1 className="mt-3 text-[40px] font-semibold leading-tight tracking-tight text-ink">{title}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 text-sm text-ink-2">
            {c.property_label ? (
              c.property_id ? (
                <Link href={`/properties/${c.property_id}`} className="hover:text-accent hover:underline">{c.property_label}</Link>
              ) : (
                c.property_label
              )
            ) : null}
            <span className="text-ink-3">·</span>
            <Link href={`/pipeline/${c.opportunity_id}`} className="hover:text-accent hover:underline">Open the deal</Link>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {c.property_id && (
            <button onClick={() => setTab("emails")} className="text-sm font-medium text-accent hover:underline">
              View email timeline
            </button>
          )}
          {can("closing", "edit") && (
            <Button onClick={() => setEditing(true)}><Pencil /> Edit</Button>
          )}
          {c.asset_pending && can("closing", "edit") && (
            <Button loading={retry.isPending} onClick={() => retry.mutate(undefined, { onSuccess: (r) => toast[r.asset_pending ? "error" : "success"](r.asset_pending ? `Still pending: ${r.asset_error ?? "unknown error"}` : "Asset created"), onError: (e) => toast.error(errorMessage(e)) })}>
              <RefreshCw /> Retry asset conversion
            </Button>
          )}
          {c.status === "completed" && can("closing", "approve") && (
            <Button onClick={() => setReopening(true)}>Reopen property</Button>
          )}
          {c.status === "open" && can("closing", "approve") && (
            <Button variant="primary" onClick={() => setCompleting(true)}>
              <CheckCircle2 /> Complete closing
            </Button>
          )}
        </div>
      </div>

      <dl className="mt-6 grid grid-cols-1 divide-y divide-line border-y border-line sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <div className="py-4 sm:pr-6">
          <dt className="text-xs text-ink-3">{c.status === "completed" ? "Closing date" : "Scheduled closing"}</dt>
          <dd className={`mt-1 text-2xl font-semibold tabular ${c.status === "open" && isOverdue(c.scheduled_closing_on) ? "text-negative" : "text-ink"}`}>
            {formatDate(c.closed_on ?? c.scheduled_closing_on) || "Not set"}
          </dd>
        </div>
        <div className="py-4 sm:px-6">
          <dt className="text-xs text-ink-3">{c.status === "completed" ? "Final purchase price" : "Purchase price"}</dt>
          <dd className="mt-1 text-2xl font-semibold tabular text-ink">{c.purchase_price != null ? formatCurrency(c.purchase_price) : "Not recorded"}</dd>
        </div>
        <div className="py-4 sm:pl-6">
          <dt className="text-xs text-ink-3">Coordinator</dt>
          <dd className="mt-1 text-2xl font-semibold text-ink">{c.coordinator_name ?? "Unassigned"}</dd>
        </div>
      </dl>

      {c.notes && <p className="mt-4 whitespace-pre-wrap text-sm text-ink-2">{c.notes}</p>}
      {c.asset_pending && (
        <p className="mt-4 flex items-center gap-2 text-sm text-caution"><AlertTriangle className="size-4" /> {c.asset_error ?? "The asset record could not be created."}</p>
      )}

      <div className="h-6" />

      <ConfirmDialog
        open={reopening}
        onOpenChange={setReopening}
        title="Reopen this property?"
        description="The closing goes back to open and the deal returns to the closing stage. Documents and email history stay as they are."
        confirmLabel="Reopen property"
        loading={reopen.isPending}
        onConfirm={() =>
          reopen.mutate(undefined, {
            onSuccess: () => {
              toast.success("Property reopened");
              setReopening(false);
            },
            onError: (e) => toast.error(errorMessage(e)),
          })
        }
      />
      <Tabs value={tab} onValueChange={setTab}>
        <TabList
          className="mb-5"
          tabs={[
            { value: "documents", label: "Documents" },
            ...(c.property_id ? [{ value: "emails", label: "Email timeline" }] : []),
            { value: "activity", label: "Activity" },
          ]}
        />
        <TabPanel value="documents"><RecordDocuments entityType="closing" entityId={c.id} /></TabPanel>
        {c.property_id && (
          <TabPanel value="emails">
            <RecordInteractions
              filter={{ property_id: c.property_id }}
              emailImport={{ links: { property_id: c.property_id, opportunity_id: c.opportunity_id }, document: { entity_type: "closing", entity_id: c.id } }}
            />
          </TabPanel>
        )}
        <TabPanel value="activity">
          <Card><CardBody><RecordTimeline entityType="closing" entityId={c.id} /></CardBody></Card>
        </TabPanel>
      </Tabs>

      <EditSheet c={c} open={editing} onOpenChange={setEditing} />
      <CompleteDialog c={c} open={completing} onOpenChange={setCompleting} />
    </>
  );
}

export default function ClosingPage({ params }: { params: { id: string } }) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <ClosingDetail id={params.id} />
    </Suspense>
  );
}
