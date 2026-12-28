"use client";

import { Suspense } from "react";

import { EmptyState, PageHeader } from "@/components/data/page";
import { PageSkeleton } from "@/components/layout/page-skeleton";
import { useAuth } from "@/lib/auth";

import { IntegrationsTab } from "@/features/platform/integrations-tab";

function PlatformView() {
  const { can, loading } = useAuth();
  if (!loading && !can("platform", "view")) {
    return <EmptyState title="No access" description="Platform administration requires the Platform & Integrations permission." />;
  }

  return (
    <>
      <PageHeader
        title="Integrations"
        description="Connect the shared mailbox so email can be filed against deals."
        breadcrumbs={[{ label: "Admin" }, { label: "Integrations" }]}
      />
      <IntegrationsTab />
    </>
  );
}

export default function PlatformPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <PlatformView />
    </Suspense>
  );
}
