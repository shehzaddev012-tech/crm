"use client";

import { Archive, ChevronLeft, Landmark, MoreHorizontal, Pencil } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Suspense, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { EmptyState } from "@/components/data/page";
import { RecordTimeline } from "@/components/data/timeline";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { Skeleton, TabList, TabPanel, Tabs } from "@/components/ui/misc";
import { PageSkeleton } from "@/components/layout/page-skeleton";
import { useUrlState } from "@/hooks/use-url-state";
import { errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatCurrency } from "@/lib/utils";

import { useDeleteLoan, useLoan } from "@/features/debt/api";
import { LoanFormSheet } from "@/features/debt/loan-forms";
import { RefinanceDate } from "@/features/debt/refinance-date";
import { RecordInteractions } from "@/features/outreach/record-interactions";

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="py-4 sm:px-6 sm:first:pl-0">
      <dt className="text-xs text-ink-3">{label}</dt>
      <dd className="mt-1 text-lg font-semibold text-ink">{children}</dd>
    </div>
  );
}

function LoanDetail({ id }: { id: string }) {
  const router = useRouter();
  const url = useUrlState();
  const { can } = useAuth();
  const { data: loan, isLoading, error } = useLoan(id);
  const remove = useDeleteLoan();
  const [editing, setEditing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const tab = url.get("tab") ?? "followups";

  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (error || !loan) {
    return <EmptyState icon={<Landmark />} title="Loan not found" description={errorMessage(error)} action={<Link href="/loans"><Button>Back to Financing</Button></Link>} />;
  }

  const archive = () =>
    remove.mutate(id, {
      onSuccess: () => {
        toast.success("Loan archived");
        router.replace("/loans");
      },
      onError: (e) => toast.error(errorMessage(e)),
    });

  const followUps = { organization_id: loan.lender_organization_id ?? undefined, property_id: loan.property_id ?? undefined };

  return (
    <>
      <Link href="/loans" className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-ink-2 hover:text-ink">
        <ChevronLeft className="size-4" /> Back to Financing
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <StatusBadge status={loan.status} />
          <h1 className="break-words motion-safe:animate-page-in mt-3 text-[34px] font-semibold leading-tight tracking-tight text-ink">{loan.label}</h1>
          <p className="mt-1 text-sm text-ink-2">{loan.property_label ?? "No property linked"}</p>
        </div>
        <div className="flex items-center gap-2">
          {can("debt", "edit") && (
            <Button variant="primary" onClick={() => setEditing(true)}>
              <Pencil /> Edit
            </Button>
          )}
          {can("debt", "delete") && (
            <Menu>
              <MenuTrigger asChild>
                <Button size="icon" aria-label="More actions">
                  <MoreHorizontal />
                </Button>
              </MenuTrigger>
              <MenuContent>
                <MenuItem icon={<Archive />} destructive onSelect={() => setArchiving(true)}>
                  Archive loan
                </MenuItem>
              </MenuContent>
            </Menu>
          )}
        </div>
      </div>

      <dl className="mt-6 grid grid-cols-1 divide-y divide-line border-y border-line sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <Fact label="Lender">
          {loan.lender_organization_id ? (
            <Link href={`/organizations/${loan.lender_organization_id}`} className="hover:text-accent hover:underline">
              {loan.lender_name ?? "Open lender"}
            </Link>
          ) : (
            loan.lender_name ?? "Not chosen"
          )}
        </Fact>
        <Fact label="Loan amount">{loan.current_balance != null ? formatCurrency(loan.current_balance) : "Not recorded"}</Fact>
        <Fact label="Refinance date">
          <RefinanceDate loan={loan} />
        </Fact>
      </dl>
      {loan.notes && <p className="mt-4 whitespace-pre-wrap text-sm text-ink-2">{loan.notes}</p>}

      <div className="mt-6">
        <Tabs value={tab} onValueChange={(v) => url.set({ tab: v === "followups" ? null : v })}>
          <TabList className="mb-5" tabs={[{ value: "followups", label: "Follow-ups" }, { value: "activity", label: "Activity" }]} />
          <TabPanel value="followups">
            {followUps.organization_id || followUps.property_id ? (
              <RecordInteractions filter={followUps} />
            ) : (
              <EmptyState title="No lender or property yet" description="Edit the loan and choose a lender to log follow-ups." />
            )}
          </TabPanel>
          <TabPanel value="activity">
            <Card>
              <CardBody>
                <RecordTimeline entityType="loan" entityId={id} />
              </CardBody>
            </Card>
          </TabPanel>
        </Tabs>
      </div>

      {can("debt", "edit") && <LoanFormSheet open={editing} onOpenChange={setEditing} loan={loan} />}
      <ConfirmDialog
        open={archiving}
        onOpenChange={setArchiving}
        title="Archive this loan?"
        description="Its history is kept. It will no longer appear in lists."
        confirmLabel="Archive"
        destructive
        loading={remove.isPending}
        onConfirm={archive}
      />
    </>
  );
}

export default function LoanPage({ params }: { params: { id: string } }) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <LoanDetail id={params.id} />
    </Suspense>
  );
}
