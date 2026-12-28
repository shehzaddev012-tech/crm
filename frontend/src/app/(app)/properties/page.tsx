"use client";

import dynamic from "next/dynamic";
import { Building2, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Suspense, useState } from "react";

import { EmptyState } from "@/components/data/page";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import { Skeleton } from "@/components/ui/misc";
import { HeaderSearch } from "@/components/data/filters";
import { PageSkeleton } from "@/components/layout/page-skeleton";
import { useListQuery } from "@/hooks/use-list-query";
import { formatCurrency, formatNumber, titleCase } from "@/lib/utils";

import { LISTING_STATUS_LABELS, LISTING_TONES, PROPERTY_TYPE_LABELS, propertyTitle, type PropertyListItem } from "@/features/properties/api";

// Opened only on click: loaded in the background, not with the page.
const PropertySheet = dynamic(() => import("@/features/properties/property-form").then((m) => m.PropertySheet), { ssr: false });

function PropertiesView() {
  const list = useListQuery<PropertyListItem>("properties", "/properties", { sort: "name" }, { pageSize: 200 });
  const { url } = list;
  const q = url.get("q") ?? "";
  const items = list.data?.items ?? [];
  const { can } = useAuth();
  const router = useRouter();
  const [adding, setAdding] = useState(false);

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[34px] font-semibold leading-tight tracking-tight text-ink">Properties</h1>
          <p className="mt-1 text-[15px] text-ink-2">Open a property to see its terms, deals, loans, people, files and email history in one place.</p>
        </div>
        <div className="flex w-full items-center gap-2 sm:w-auto">
        {can("properties", "create") && (
          <Button variant="primary" onClick={() => setAdding(true)}>
            <Plus className="size-4" /> Add property
          </Button>
        )}
        <HeaderSearch value={q} onChange={(v) => url.set({ q: v || null, page: null })} placeholder="Search by name or address" className="w-full sm:w-72" />
        </div>
      </div>
      <PropertySheet open={adding} onOpenChange={setAdding} onSaved={(p) => router.push(`/properties/${p.id}`)} />

      <p className="mt-6 border-b border-line pb-3 text-lg font-semibold text-ink">
        {list.isLoading ? "Loading" : `${list.data?.total ?? 0} propert${list.data?.total === 1 ? "y" : "ies"}`}
      </p>

      {list.isLoading ? (
        <Skeleton className="mt-4 h-48" />
      ) : items.length === 0 ? (
        <EmptyState icon={<Building2 />} title={q ? "No properties match" : "No properties yet"} description="Add a property, or it is added when you create a deal for it." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left">
            <thead>
              <tr className="border-b border-line text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                <th className="py-3 pr-4 font-semibold">Property</th>
                <th className="px-4 py-3 font-semibold">Type</th>
                <th className="px-4 py-3 text-right font-semibold">Asking price</th>
                <th className="px-4 py-3 text-right font-semibold">Building SF</th>
                <th className="px-4 py-3 font-semibold">Listing</th>
                <th className="py-3 pl-4 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {items.map((p) => (
                <tr key={p.id} className="group hover:bg-subtle/60">
                  <td className="py-3.5 pr-4">
                    <Link href={`/properties/${p.id}`} className="block font-semibold text-ink group-hover:text-accent">
                      {propertyTitle(p)}
                    </Link>
                    <span className="text-sm text-ink-3">{[p.address_line, p.city, p.state].filter(Boolean).join(", ")}</span>
                  </td>
                  <td className="px-4 py-3.5 text-sm text-ink-2">{PROPERTY_TYPE_LABELS[p.property_type] ?? titleCase(p.property_type)}</td>
                  <td className="px-4 py-3.5 text-right text-sm tabular text-ink">{p.asking_price != null ? formatCurrency(p.asking_price) : "—"}</td>
                  <td className="px-4 py-3.5 text-right text-sm tabular text-ink">{p.building_area_sf != null ? formatNumber(p.building_area_sf) : "—"}</td>
                  <td className="px-4 py-3.5">
                    <Badge tone={LISTING_TONES[p.listing_status] ?? "neutral"}>{LISTING_STATUS_LABELS[p.listing_status] ?? p.listing_status}</Badge>
                  </td>
                  <td className="py-3.5 pl-4">
                    <StatusBadge status={p.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export default function PropertiesPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <PropertiesView />
    </Suspense>
  );
}
