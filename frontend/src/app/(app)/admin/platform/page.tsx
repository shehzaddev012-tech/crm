"use client";

import { Suspense } from "react";

import { EmptyState, PageHeader } from "@/components/data/page";
import { TabList, TabPanel, Tabs } from "@/components/ui/misc";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/lib/auth";

import { BusinessRulesTab } from "@/features/platform/business-rules-tab";
import { IntegrationsTab } from "@/features/platform/integrations-tab";
import { OverviewTab } from "@/features/platform/overview-tab";

const TABS = [
  { value: "overview", label: "Overview" },
  { value: "integrations", label: "Integrations" },
  { value: "rules", label: "Business rules" },
];

function PlatformView() {
  const { can, loading } = useAuth();
  const url = useUrlState();
  const raw = url.get("tab");
  const tab = TABS.some((t) => t.value === raw) ? (raw as string) : "overview";
  
  if (!loading && !can("platform", "view")) {
    return <EmptyState title="No access" description="Platform administration requires the Platform & Integrations permission." />;
  }

  return (
    <>
      <PageHeader
        title="Platform"
        description="Connected accounts and the rules that run the automations."
        breadcrumbs={[{ label: "Admin" }, { label: "Platform" }]}
      />
      <Tabs value={tab} onValueChange={(v) => url.replaceAll({ tab: v === "overview" ? null : v })}>
        <TabList className="mb-5 overflow-x-auto scrollbar-thin" tabs={TABS} />
        <TabPanel value="overview">{tab === "overview" && <OverviewTab />}</TabPanel>
        <TabPanel value="integrations">{tab === "integrations" && <IntegrationsTab />}</TabPanel>
        <TabPanel value="rules">{tab === "rules" && <BusinessRulesTab />}</TabPanel>
      </Tabs>
    </>
  );
}

export default function PlatformPage() {
  return (
    <Suspense>
      <PlatformView />
    </Suspense>
  );
}
