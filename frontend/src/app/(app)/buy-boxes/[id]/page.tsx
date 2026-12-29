"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Suspense, useState } from "react";
import { toast } from "sonner";

import { EmptyState, FieldGrid, FieldItem } from "@/components/data/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Checkbox, Skeleton } from "@/components/ui/misc";
import { PageSkeleton } from "@/components/layout/page-skeleton";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatCurrency, formatPercent } from "@/lib/utils";

import {
  BuyBoxSheet, ChecksList, fmtSf, LEASE_TYPE_LABELS, RESULT_LABELS, RESULT_TONES, TENANT_CREDIT_LABELS, useBuyBox, useBuyBoxProperties,
} from "@/features/buybox/api";
import { PROPERTY_TYPE_LABELS } from "@/features/properties/api";

const range = (lo: number | null, hi: number | null, f: (n: number) => string | null) =>
  lo != null && hi != null ? `${f(lo)} to ${f(hi)}` : lo != null ? `at least ${f(lo)}` : hi != null ? `at most ${f(hi)}` : null;
const join = (xs: string[], labels?: Record<string, string>) => (xs.length ? xs.map((x) => labels?.[x] ?? x).join(", ") : null);

function BuyBoxDetail({ id }: { id: string }) {
  const { can } = useAuth();
  const router = useRouter();
  const qc = useQueryClient();
  const { data: b, isLoading } = useBuyBox(id);
  const [includeFail, setIncludeFail] = useState(false);
  const matches = useBuyBoxProperties(id, includeFail);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const del = useMutation({ mutationFn: () => api.delete(`/buy-boxes/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ["buy-boxes"] }) });

  if (isLoading) return <Skeleton className="h-64" />;
  if (!b) return <EmptyState title="Buying criteria not found" />;
  const rows = matches.data ?? [];
  const fits = rows.filter((m) => m.result === "pass").length;

  return (
    <>
      {b.buyer_href && (
        <Link href={b.buyer_href} className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-ink-2 hover:text-ink">
          <ChevronLeft className="size-4" /> {b.buyer_label}
        </Link>
      )}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="break-words motion-safe:animate-page-in text-[34px] font-semibold leading-tight tracking-tight text-ink">{b.name}</h1>
          <p className="mt-1 text-sm text-ink-2">Buying criteria for {b.buyer_label ?? "a buyer"}</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={b.is_active ? "green" : "neutral"}>{b.is_active ? "Active" : "Inactive"}</Badge>
          {can("buybox", "edit") && <Button onClick={() => setEditing(true)}>Edit</Button>}
          {can("buybox", "delete") && (
            <Button size="icon" aria-label="Delete" onClick={() => setDeleting(true)}>
              <Trash2 />
            </Button>
          )}
        </div>
      </div>

      <div className="mt-6 grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card>
            <CardHeader
              title="Matching properties"
              description={matches.isLoading ? "Checking…" : `${fits} fit, ${rows.length - fits} ${includeFail ? "need data or do not fit" : "need more data"}`}
              actions={
                <label className="flex cursor-pointer items-center gap-1.5 text-xs text-ink-2">
                  <Checkbox checked={includeFail} onChange={setIncludeFail} label="Show properties that do not fit" /> Show ones that do not fit
                </label>
              }
            />
            <CardBody className="space-y-3 text-sm">
              {rows.length === 0 && !matches.isLoading ? (
                <p className="text-ink-3">No properties fit these criteria yet.</p>
              ) : (
                rows.map((m) => (
                  <details key={m.property_id} className="border-b border-line pb-3 last:border-0 last:pb-0">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-3">
                      <span className="min-w-0">
                        <Link href={`/properties/${m.property_id}`} className="font-medium text-ink hover:text-accent">{m.property_label}</Link>
                        <span className="block text-xs text-ink-3">
                          {[[m.city, m.state].filter(Boolean).join(", "), m.property_type && PROPERTY_TYPE_LABELS[m.property_type], m.asking_price != null && formatCurrency(m.asking_price), m.cap_rate != null && `${formatPercent(m.cap_rate, 2)} cap`].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                      <Badge tone={RESULT_TONES[m.result]}>{RESULT_LABELS[m.result]}</Badge>
                    </summary>
                    <div className="mt-2"><ChecksList checks={m.checks} /></div>
                  </details>
                ))
              )}
            </CardBody>
          </Card>
        </div>
        <Card>
          <CardHeader title="Criteria" />
          <CardBody>
            <FieldGrid cols={1}>
              <FieldItem label="States">{join(b.states)}</FieldItem>
              <FieldItem label="Cities">{join(b.cities)}</FieldItem>
              <FieldItem label="Counties">{join(b.counties)}</FieldItem>
              <FieldItem label="Property types">{join(b.property_types, PROPERTY_TYPE_LABELS)}</FieldItem>
              <FieldItem label="Price">{range(b.min_price, b.max_price, (n) => formatCurrency(n))}</FieldItem>
              <FieldItem label="Cap rate">{range(b.min_cap_rate, b.max_cap_rate, (n) => `${n}%`)}</FieldItem>
              <FieldItem label="Building size">{range(b.min_building_sf, b.max_building_sf, fmtSf)}</FieldItem>
              <FieldItem label="Tenant credit">{join(b.tenant_credit, TENANT_CREDIT_LABELS)}</FieldItem>
              <FieldItem label="Lease type">{join(b.lease_types, LEASE_TYPE_LABELS)}</FieldItem>
              <FieldItem label="Lease term left">{b.min_lease_years != null ? `at least ${b.min_lease_years} years` : null}</FieldItem>
              <FieldItem label="Occupancy">{b.min_occupancy_pct != null ? `at least ${b.min_occupancy_pct}%` : null}</FieldItem>
            </FieldGrid>
            {b.tenant_notes && <p className="mt-4 whitespace-pre-wrap border-t border-line pt-3 text-sm text-ink-2">{b.tenant_notes}</p>}
            {b.notes && <p className="mt-4 whitespace-pre-wrap border-t border-line pt-3 text-sm text-ink-2">{b.notes}</p>}
            <p className="mt-4 border-t border-line pt-3 text-xs text-ink-3">
              Tenant credit and lease type come from the propertyTenant credit and lease type are read from the property&apos;s tags (for example &quot;nnn&quot; or &quot;investment_grade&quot;).apos;s lease fields (or tags like Tenant credit and lease type are read from the property&apos;s tags (for example &quot;nnn&quot; or &quot;investment_grade&quot;).quot;nnnTenant credit and lease type are read from the property&apos;s tags (for example &quot;nnn&quot; or &quot;investment_grade&quot;).quot; on older records).
            </p>
          </CardBody>
        </Card>
      </div>

      <BuyBoxSheet open={editing} onOpenChange={setEditing} box={b} owner={{}} />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete these buying criteria?"
        description="The buyer will no longer be matched with properties on these criteria."
        confirmLabel="Delete"
        destructive
        loading={del.isPending}
        onConfirm={() => del.mutate(undefined, { onSuccess: () => router.replace(b.buyer_href ?? "/people"), onError: (e) => toast.error(errorMessage(e)) })}
      />
    </>
  );
}

export default function BuyBoxPage({ params }: { params: { id: string } }) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <BuyBoxDetail id={params.id} />
    </Suspense>
  );
}
