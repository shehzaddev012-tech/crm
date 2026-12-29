"use client";

import { ChevronLeft, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Suspense, useState } from "react";
import { toast } from "sonner";

import { EmptyState } from "@/components/data/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/misc";
import { PageSkeleton } from "@/components/layout/page-skeleton";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn, formatCurrency, formatDate, formatPercent } from "@/lib/utils";

import {
  LenderDialog,
  LoanRequestSheet,
  PURPOSE_LABELS,
  REQUEST_STATUS_LABELS,
  RESPONSE_LABELS,
  RESPONSE_TONES,
  useLoanRequest,
  useRequestMutation,
  type RequestLender,
} from "@/features/debt/requests";

function Quote({ l }: { l: RequestLender }) {
  if (l.response !== "quoted" && l.response !== "accepted") return <span className="text-ink-3">—</span>;
  const parts = [
    l.quote_amount != null && formatCurrency(l.quote_amount),
    l.quote_rate != null && formatPercent(l.quote_rate, 3),
    l.quote_term_months != null && `${l.quote_term_months} mo term`,
    l.quote_amortization_months != null && `${l.quote_amortization_months} mo amort.`,
  ].filter(Boolean);
  return (
    <div>
      <p className="tabular text-ink">{parts.join(" · ") || "Quoted"}</p>
      {l.quote_notes && <p className="text-xs text-ink-3">{l.quote_notes}</p>}
    </div>
  );
}

function RequestDetail({ id }: { id: string }) {
  const { can } = useAuth();
  const router = useRouter();
  const { data: r, isLoading } = useLoanRequest(id);
  const [editing, setEditing] = useState(false);
  const [lenderOpen, setLenderOpen] = useState(false);
  const [lender, setLender] = useState<RequestLender | null>(null);
  const [accepting, setAccepting] = useState<RequestLender | null>(null);
  const [removing, setRemoving] = useState<RequestLender | null>(null);
  const [deleting, setDeleting] = useState(false);
  const accept = useRequestMutation((l: RequestLender) => api.post<{ loan_id: string }>(`/loan-requests/${id}/lenders/${l.id}/accept`));
  const removeLender = useRequestMutation((l: RequestLender) => api.delete(`/loan-requests/${id}/lenders/${l.id}`));
  const close = useRequestMutation((status: string) => api.patch(`/loan-requests/${id}`, { status }));
  const del = useRequestMutation(() => api.delete(`/loan-requests/${id}`));

  if (isLoading) return <Skeleton className="h-64" />;
  if (!r) return <EmptyState title="Loan request not found" />;
  const editable = can("debt", "edit") && r.status === "open";

  const openLender = (l: RequestLender | null) => {
    setLender(l);
    setLenderOpen(true);
  };

  return (
    <>
      <Link href="/loans/requests" className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-ink-2 hover:text-ink">
        <ChevronLeft className="size-4" /> All loan requests
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="break-words motion-safe:animate-page-in text-[34px] font-semibold leading-tight tracking-tight text-ink">{r.title}</h1>
          <p className="mt-1 text-sm text-ink-2">
            {r.property_id ? (
              <Link href={`/properties/${r.property_id}`} className="hover:text-accent hover:underline">
                {r.property_label}
              </Link>
            ) : (
              "No property linked"
            )}
            {r.owner_name && ` · ${r.owner_name}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={r.status === "won" ? "green" : r.status === "open" ? "blue" : "neutral"}>{REQUEST_STATUS_LABELS[r.status] ?? r.status}</Badge>
          {r.loan_id && (
            <Link href={`/loans/${r.loan_id}`} className="text-sm font-medium text-accent hover:underline">
              Open the loan
            </Link>
          )}
          {editable && <Button onClick={() => setEditing(true)}>Edit</Button>}
          {can("debt", "edit") && r.status === "open" && (
            <Button onClick={() => close.mutate("closed", { onSuccess: () => toast.success("Request closed"), onError: (e) => toast.error(errorMessage(e)) })}>
              Close without a loan
            </Button>
          )}
          {can("debt", "edit") && r.status === "closed" && (
            <Button onClick={() => close.mutate("open", { onSuccess: () => toast.success("Request reopened"), onError: (e) => toast.error(errorMessage(e)) })}>Reopen</Button>
          )}
          {can("debt", "delete") && (
            <Button size="icon" aria-label="Delete request" onClick={() => setDeleting(true)}>
              <Trash2 />
            </Button>
          )}
        </div>
      </div>

      <div className="mt-6 grid grid-cols-2 divide-line rounded-lg border border-line bg-surface sm:grid-cols-4 sm:divide-x">
        {[
          ["Purpose", PURPOSE_LABELS[r.purpose] ?? r.purpose],
          ["Amount needed", r.amount != null ? formatCurrency(r.amount) : "Not set"],
          ["Needed by", r.needed_by ? formatDate(r.needed_by) : "Not set"],
          ["Lenders", `${r.lender_count} sent · ${r.quote_count} quoted`],
        ].map(([label, value]) => (
          <div key={label} className="px-4 py-3">
            <p className="text-xs text-ink-3">{label}</p>
            <p className="mt-0.5 font-semibold text-ink">{value}</p>
          </div>
        ))}
      </div>
      {r.notes && <p className="mt-3 whitespace-pre-wrap text-sm text-ink-2">{r.notes}</p>}

      <Card className="mt-6">
        <CardHeader
          title="Lenders"
          description="Who it was sent to, when to follow up, and what each lender answered."
          actions={
            editable && (
              <Button size="sm" variant="primary" onClick={() => openLender(null)}>
                <Plus /> Add lender
              </Button>
            )
          }
        />
        {r.lenders.length === 0 ? (
          <CardBody>
            <p className="text-sm text-ink-3">No lenders yet. Add each lender you send this request to.</p>
          </CardBody>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-sm">
              <thead className="border-b border-line text-xs text-ink-3">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Lender</th>
                  <th className="px-4 py-2.5 font-medium">Sent</th>
                  <th className="px-4 py-2.5 font-medium">Follow up</th>
                  <th className="px-4 py-2.5 font-medium">Response</th>
                  <th className="px-4 py-2.5 font-medium">Quote</th>
                  <th className="px-4 py-2.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {r.lenders.map((l) => (
                  <tr key={l.id}>
                    <td className="px-4 py-3">
                      {l.lender_organization_id ? (
                        <Link href={`/organizations/${l.lender_organization_id}`} className="font-medium text-ink hover:text-accent">
                          {l.lender_name}
                        </Link>
                      ) : (
                        <span className="font-medium text-ink">{l.lender_name}</span>
                      )}
                      {(l.contact_name || l.contact_email) && <p className="text-xs text-ink-3">{[l.contact_name, l.contact_email].filter(Boolean).join(" · ")}</p>}
                    </td>
                    <td className="px-4 py-3 text-ink-2">{l.sent_on ? formatDate(l.sent_on) : "—"}</td>
                    <td className={cn("px-4 py-3", l.follow_up_overdue ? "font-medium text-negative" : "text-ink-2")}>
                      {l.follow_up_on && (l.response === "sent" || l.response === "no_response") ? formatDate(l.follow_up_on) : "—"}
                      {l.follow_up_overdue && " · overdue"}
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={RESPONSE_TONES[l.response] ?? "neutral"}>{RESPONSE_LABELS[l.response] ?? l.response}</Badge>
                    </td>
                    <td className="px-4 py-3">
                      <Quote l={l} />
                    </td>
                    <td className="px-4 py-3">
                      {editable && l.response !== "accepted" && (
                        <div className="flex justify-end gap-1.5">
                          {l.response === "quoted" && can("debt", "create") && (
                            <Button size="sm" variant="primary" onClick={() => setAccepting(l)}>
                              Accept quote
                            </Button>
                          )}
                          <Button size="sm" onClick={() => openLender(l)}>
                            Update
                          </Button>
                          <Button size="sm" variant="ghost" aria-label={`Remove ${l.lender_name}`} onClick={() => setRemoving(l)}>
                            <Trash2 />
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <LoanRequestSheet open={editing} onOpenChange={setEditing} request={r} />
      <LenderDialog open={lenderOpen} onOpenChange={setLenderOpen} requestId={id} lender={lender} />
      <ConfirmDialog
        open={!!accepting}
        onOpenChange={(v) => !v && setAccepting(null)}
        title={`Accept ${accepting?.lender_name ?? "this"} quote?`}
        description="This creates an approved loan with the quoted terms, marks the request as won and closes the other lenders' follow-ups."
        confirmLabel="Accept and create loan"
        loading={accept.isPending}
        onConfirm={() =>
          accepting &&
          accept.mutate(accepting, {
            onSuccess: (res) => {
              toast.success("Loan created from the quote");
              setAccepting(null);
              router.push(`/loans/${(res as { loan_id: string }).loan_id}`);
            },
            onError: (e) => toast.error(errorMessage(e)),
          })
        }
      />
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(v) => !v && setRemoving(null)}
        title={`Remove ${removing?.lender_name ?? "this lender"}?`}
        description="Its follow-up reminder is closed too."
        confirmLabel="Remove"
        destructive
        loading={removeLender.isPending}
        onConfirm={() => removing && removeLender.mutate(removing, { onSuccess: () => setRemoving(null), onError: (e) => toast.error(errorMessage(e)) })}
      />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete this loan request?"
        description="Its lenders and open follow-ups are removed. A loan already created from it is kept."
        confirmLabel="Delete"
        destructive
        loading={del.isPending}
        onConfirm={() => del.mutate(undefined, { onSuccess: () => router.replace("/loans/requests"), onError: (e) => toast.error(errorMessage(e)) })}
      />
    </>
  );
}

export default function LoanRequestPage({ params }: { params: { id: string } }) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <RequestDetail id={params.id} />
    </Suspense>
  );
}
