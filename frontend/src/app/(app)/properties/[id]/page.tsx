"use client";

import dynamic from "next/dynamic";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, MapPin } from "lucide-react";
import Link from "next/link";
import { Suspense, useState, type ReactNode } from "react";

import { EmptyState } from "@/components/data/page";
import { RecordTimeline } from "@/components/data/timeline";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/misc";
import { PageSkeleton } from "@/components/layout/page-skeleton";
import { useUrlState } from "@/hooks/use-url-state";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn, formatCurrency, formatDate, formatNumber, formatPercent, titleCase } from "@/lib/utils";

import type { ClosingListItem } from "@/features/closing/api";
import { MatchingBuyersCard } from "@/features/buybox/api";
import { PropertyBuyersTab } from "@/features/buybox/interests";
import { OutreachPauseBar } from "@/features/properties/outreach-pause";
import { PropertyDebtTab } from "@/features/debt/property-debt-tab";
import { RecordDocuments } from "@/features/documents/record-documents";
import { RecordInteractions } from "@/features/outreach/record-interactions";
import { stageLabel, type OpportunityListItem } from "@/features/pipeline/api";
import {
  LEASE_TYPE_LABELS, LISTING_STATUS_LABELS, LISTING_TONES, PROPERTY_TYPE_LABELS, propertyTitle, TENANT_CREDIT_LABELS, useProperty, type Property,
} from "@/features/properties/api";
import { BrochureCard } from "@/features/properties/brochure-card";

// Opened only on click: loaded in the background, not with the page.
const PropertySheet = dynamic(() => import("@/features/properties/property-form").then((m) => m.PropertySheet), { ssr: false });

type Deal = OpportunityListItem;
type Linked = { type: "person" | "organization"; id: string; name: string };

function usePropertyDeals(propertyId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["opportunities", "by-property", propertyId],
    queryFn: () => api.get<{ items: Deal[]; total: number }>("/opportunities", { property_id: propertyId, page_size: 100}),
    enabled,
  });
}

function usePropertyClosings(propertyId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["closings", "by-property", propertyId],
    queryFn: () => api.get<{ items: ClosingListItem[]; total: number }>("/closings", { property_id: propertyId, page_size: 100 }),
    enabled,
  });
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="px-4 py-3">
      <p className="text-xs text-ink-3">{label}</p>
      <p className="mt-0.5 font-semibold tabular text-ink">{children ?? <span className="font-normal text-ink-3">Not set</span>}</p>
    </div>
  );
}

function Terms({ p }: { p: Property }) {
  const cap = p.noi != null && p.asking_price ? (p.noi / p.asking_price) * 100 : null;
  const money = (v: number | null) => (v != null ? formatCurrency(v) : null);
  const facts: [string, ReactNode][] = [
    ["Asking price", money(p.asking_price)],
    ["NOI", money(p.noi)],
    ["Cap rate", cap != null ? formatPercent(cap, 2) : null],
    ["Occupancy", p.occupancy_pct != null ? formatPercent(p.occupancy_pct) : null],
    ["WALE", p.wale_years != null ? `${formatNumber(p.wale_years, 1)} years` : null],
    ["Tenant", p.tenant_name],
    ["Tenant credit", p.tenant_credit ? TENANT_CREDIT_LABELS[p.tenant_credit] : null],
    ["Lease type", p.lease_type ? LEASE_TYPE_LABELS[p.lease_type] : null],
    ["Lease ends", p.lease_expiration ? formatDate(p.lease_expiration) : null],
    ["Building", p.building_area_sf != null ? `${formatNumber(p.building_area_sf)} SF` : null],
    ["Land", p.land_area_acres != null ? `${formatNumber(p.land_area_acres, 2)} acres` : null],
    ["Year built", p.year_built],
    ["Last sale", p.last_sale_price != null ? `${formatCurrency(p.last_sale_price)}${p.last_sale_date ? ` · ${formatDate(p.last_sale_date)}` : ""}` : null],
    ["Zoning", p.zoning],
    ["Flood zone", p.flood_zone],
    ["Traffic count", p.traffic_count != null ? formatNumber(p.traffic_count) : null],
  ];
  return (
    <Card>
      <CardHeader title="Terms" />
      <CardBody>
        <div className="grid grid-cols-2 divide-line rounded-md border border-line sm:grid-cols-3 [&>*]:border-b [&>*]:border-line">
          {facts.map(([label, value]) => (
            <Fact key={label} label={label}>
              {value}
            </Fact>
          ))}
        </div>
        {p.notes && <p className="mt-3 whitespace-pre-wrap text-sm text-ink-2">{p.notes}</p>}
      </CardBody>
    </Card>
  );
}

function DealsCard({ deals, loading }: { deals: Deal[]; loading: boolean }) {
  return (
    <Card>
      <CardHeader title="Deals" description="Every deal on this property, including ones not pursued." />
      {loading ? (
        <CardBody>
          <Skeleton className="h-16" />
        </CardBody>
      ) : deals.length === 0 ? (
        <EmptyState title="No deals yet" />
      ) : (
        <ul className="divide-y divide-line">
          {deals.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <Link href={`/pipeline/${d.id}`} className="font-semibold text-ink hover:text-accent">
                  {d.title}
                </Link>
                <p className="text-sm text-ink-3">
                  {d.owner_name ?? "No owner"}
                  {d.next_action && ` · Next: ${d.next_action}`}
                  {d.next_action_at && ` · due ${formatDate(d.next_action_at)}`}
                </p>
              </div>
              <div className="flex items-center gap-3">
                {d.offer_price != null && <span className="text-sm tabular text-ink-2">{formatCurrency(d.offer_price)}</span>}
                <StatusBadge status={d.stage} label={stageLabel(d.stage)} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function ClosingsCard({ closings }: { closings: ClosingListItem[] }) {
  if (closings.length === 0) return null;
  return (
    <Card>
      <CardHeader title="Closings" />
      <ul className="divide-y divide-line">
        {closings.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <Link href={`/closings/${c.id}`} className="font-semibold text-ink hover:text-accent">
              {c.opportunity_title ?? "Closing"}
            </Link>
            <span className="text-sm text-ink-2">
              {c.closed_on ? `Closed ${formatDate(c.closed_on)}` : c.scheduled_closing_on ? `Scheduled ${formatDate(c.scheduled_closing_on)}` : titleCase(c.status)}
              {c.purchase_price != null && ` · ${formatCurrency(c.purchase_price)}`}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function PeopleCard({ propertyId, deals }: { propertyId: string; deals: Deal[] }) {
  const { data: linked = [] } = useQuery({
    queryKey: ["properties", propertyId, "people"],
    queryFn: () => api.get<Linked[]>(`/properties/${propertyId}/people`),
  });
  const seen = new Map<string, { href: string; label: string; role: string }>();
  for (const x of linked)
    seen.set(x.type + x.id, { href: x.type === "person" ? `/people/${x.id}` : `/organizations/${x.id}`, label: x.name, role: x.type === "person" ? "Contact" : "Company" });
  for (const d of deals) if (d.owner_id && d.owner_name) seen.set(`u${d.owner_id}`, { href: "", label: d.owner_name, role: "Deal owner" });
  const people = Array.from(seen.values());
  return (
    <Card>
      <CardHeader title="People" />
      <CardBody className="space-y-2.5 text-sm">
        {people.length === 0 ? (
          <p className="text-ink-3">No people linked through its deals yet.</p>
        ) : (
          people.map((x) => (
            <div key={`${x.role}${x.label}`} className="flex items-center justify-between gap-2">
              {x.href ? (
                <Link href={x.href} className="font-medium text-ink hover:text-accent">
                  {x.label}
                </Link>
              ) : (
                <span className="font-medium text-ink">{x.label}</span>
              )}
              <span className="text-xs text-ink-3">{x.role}</span>
            </div>
          ))
        )}
      </CardBody>
    </Card>
  );
}

function PropertyDetail({ id }: { id: string }) {
  const { can } = useAuth();
  const url = useUrlState();
  const { data: p, isLoading } = useProperty(id);
  const deals = usePropertyDeals(id, can("pipeline"));
  const closings = usePropertyClosings(id, can("closing"));
  const [editing, setEditing] = useState(false);

  const TABS = [
    { value: "overview", label: "Overview" },
    ...(can("buybox") ? [{ value: "buyers", label: "Buyers" }] : []),
    ...(can("debt") ? [{ value: "financing", label: "Financing" }] : []),
    ...(can("documents") ? [{ value: "documents", label: "Files" }] : []),
    ...(can("outreach") ? [{ value: "emails", label: "Email history" }] : []),
    { value: "activity", label: "Activity" },
  ];
  const tab = TABS.some((t) => t.value === url.get("tab")) ? url.get("tab")! : "overview";

  if (isLoading) return <Skeleton className="h-64" />;
  if (!p) return <EmptyState title="Property not found" description="It may have been archived, or you may not have access to it." />;

  const dealItems = deals.data?.items ?? [];
  const place = [p.address_line, p.city, p.state, p.postal_code].filter(Boolean).join(", ");

  return (
    <>
      <Link href="/properties" className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-ink-2 hover:text-ink">
        <ChevronLeft className="size-4" /> All properties
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="break-words motion-safe:animate-page-in text-[34px] font-semibold leading-tight tracking-tight text-ink">{propertyTitle(p)}</h1>
          <p className="mt-1 flex items-center gap-1.5 text-sm text-ink-2">
            <MapPin className="size-4 text-ink-3" /> {place}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-sm text-ink-2">{PROPERTY_TYPE_LABELS[p.property_type] ?? titleCase(p.property_type)}</span>
          <StatusBadge status={p.status} />
          <Badge tone={LISTING_TONES[p.listing_status] ?? "neutral"}>{LISTING_STATUS_LABELS[p.listing_status] ?? p.listing_status}</Badge>
          {can("properties", "edit") && <Button onClick={() => setEditing(true)}>Edit</Button>}
        </div>
      </div>
      <PropertySheet open={editing} onOpenChange={setEditing} property={p} />

      <nav className="scrollbar-none mt-5 flex gap-6 overflow-x-auto shadow-[inset_0_-1px_0_rgb(var(--line))]" aria-label="Property sections">
        {TABS.map((t) => (
          <button
            key={t.value}
            onClick={() => url.set({ tab: t.value === "overview" ? null : t.value })}
            aria-current={tab === t.value ? "page" : undefined}
            className={cn("shrink-0 whitespace-nowrap border-b-2 pb-2.5 text-[15px] font-medium transition-colors", tab === t.value ? "border-accent text-accent" : "border-transparent text-ink-2 hover:text-ink")}
          >
            {t.label}
          </button>
        ))}
      </nav>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-6">
          {tab === "overview" && (
            <>
              <Terms p={p} />
              {can("pipeline") && <DealsCard deals={dealItems} loading={deals.isLoading} />}
              <ClosingsCard closings={closings.data?.items ?? []} />
            </>
          )}
          {tab === "buyers" && (
            <>
              <OutreachPauseBar p={p} />
              <PropertyBuyersTab propertyId={id} brochureApproved={!!p.brochure_approved_at} />
            </>
          )}
          {tab === "financing" && <PropertyDebtTab propertyId={id} />}
          {tab === "documents" && <RecordDocuments entityType="property" entityId={id} />}
          {tab === "emails" && <RecordInteractions filter={{ property_id: id }} emailImport={{ links: { property_id: id }, document: { entity_type: "property", entity_id: id } }} />}
          {tab === "activity" && (
            <Card>
              <CardHeader title="Everything that happened" />
              <CardBody>
                <RecordTimeline entityType="property" entityId={id} />
              </CardBody>
            </Card>
          )}
        </div>
        <aside className="space-y-6">
          <BrochureCard p={p} />
          <PeopleCard propertyId={id} deals={dealItems} />
          <MatchingBuyersCard propertyId={id} />
        </aside>
      </div>
    </>
  );
}

export default function PropertyPage({ params }: { params: { id: string } }) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <PropertyDetail id={params.id} />
    </Suspense>
  );
}
