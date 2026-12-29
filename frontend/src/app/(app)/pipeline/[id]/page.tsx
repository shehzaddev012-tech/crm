"use client";

import dynamic from "next/dynamic";
import { ArrowRight, Check, ChevronLeft, Circle, FileSignature, Info, MapPin, MoreHorizontal, ShieldAlert, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Suspense, useState, type ReactNode } from "react";

import { EmptyState } from "@/components/data/page";
import { RecordTimeline } from "@/components/data/timeline";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { Avatar, Skeleton } from "@/components/ui/misc";
import { PageSkeleton } from "@/components/layout/page-skeleton";
import { useUrlState } from "@/hooks/use-url-state";
import { errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn, formatCurrency, formatDate, formatDateTime, formatPercent, formatRelative, isOverdue, titleCase } from "@/lib/utils";

import { DDTab } from "@/features/contracts/dd-tab";
import { useContract, useContractsFor } from "@/features/contracts/api";
import { RecordCriticalDates } from "@/features/contracts/record-critical-dates";
import { PropertyDebtTab } from "@/features/debt/property-debt-tab";
import { RecordDocuments } from "@/features/documents/record-documents";
import { RecordInteractions } from "@/features/outreach/record-interactions";
import {
  DEAD_REASON_LABELS,
  ACTIVE_STAGES,
  PROGRESSION,
  stageLabel,
  useDeleteOpportunity,
  useGates,
  useOpportunity,
  useStageEvents,
  type Opportunity,
  type Stage,
} from "@/features/pipeline/api";
import { CommissionDialog, DealFactsCard, useDealFacts } from "@/features/pipeline/deal-facts";
import { StartChecklistDialog } from "@/features/contracts/start-checklist";
import { QuickLoiDialog } from "@/features/offers/quick-loi";
import { DealGmailCard, PurchaseCheckBar } from "@/features/google/deal-gmail";
import { MoveStageDialog } from "@/features/pipeline/move-dialog";
import { PROPERTY_TYPE_LABELS, useProperty } from "@/features/properties/api";

// Opened only on click: loaded in the background, not with the page.
const OpportunityEditSheet = dynamic(() => import("@/features/pipeline/opportunity-form").then((m) => m.OpportunityEditSheet), { ssr: false });

function NextGate({ o, onMove }: { o: Opportunity; onMove: (s: Stage) => void }) {
  const { can } = useAuth();
  const { data, isLoading } = useGates(o.id);
  if (isLoading) return <Skeleton className="h-32 w-full" />;
  const next = data?.next_stage;
  const gate = data?.stages.find((s) => s.stage === next);
  if (!data || !next || !gate) {
    return (
      <Card>
        <CardHeader title="Next stage" />
        <CardBody className="text-sm text-ink-2">
          {o.stage === "closed"
            ? "Closed — this transaction record is immutable."
            : "Reactivate this opportunity by moving it to an active stage. The target stage's requirements apply."}
        </CardBody>
      </Card>
    );
  }
  return (
    <Card>
      <CardHeader
        title={`Ready for ${stageLabel(next).toLowerCase()}?`}
        description={gate.ready ? "All requirements are met." : "These requirements block advancement."}
        actions={
          can("pipeline", "edit") && (
            <Button size="sm" variant={gate.ready ? "primary" : "secondary"} onClick={() => onMove(next)}>
              {gate.ready ? "Advance" : "Complete"} <ArrowRight />
            </Button>
          )
        }
      />
      <CardBody>
        <ul className="space-y-2">
          {gate.requirements.map((r) => (
            <li key={r.key} className="flex items-start gap-2 text-sm">
              {!r.blocking ? (
                <Info className="mt-0.5 size-4 shrink-0 text-ink-3" />
              ) : r.met ? (
                <Check className="mt-0.5 size-4 shrink-0 text-positive" />
              ) : r.fields.length ? (
                <Circle className="mt-0.5 size-4 shrink-0 text-caution" />
              ) : (
                <X className="mt-0.5 size-4 shrink-0 text-negative" />
              )}
              <div className="min-w-0">
                <p className="text-ink">{r.label}</p>
                {r.detail && <p className="text-xs text-ink-3">{r.detail}</p>}
              </div>
            </li>
          ))}
        </ul>
      </CardBody>
    </Card>
  );
}

function StageHistory({ id }: { id: string }) {
  const { data, isLoading } = useStageEvents(id);
  if (isLoading) return <Skeleton className="h-24 w-full" />;
  if (!data?.length) return <p className="text-sm text-ink-3">No stage movements yet.</p>;
  return (
    <ol className="relative space-y-4 before:absolute before:bottom-2 before:left-3 before:top-2 before:w-px before:bg-line">
      {data.map((e) => (
        <li key={e.id} className="relative flex gap-3">
          <Avatar name={e.actor_name ?? "System"} className="relative z-10 ring-4 ring-surface" />
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-1.5 text-sm text-ink">
              <span className="font-medium">{e.actor_name ?? "System"}</span>
              {e.from_stage ? (
                <>
                  <span className="text-ink-2">moved</span>
                  <StatusBadge status={e.from_stage} label={stageLabel(e.from_stage)} />
                  <ArrowRight className="size-3 text-ink-3" />
                </>
              ) : (
                <span className="text-ink-2">created in</span>
              )}
              <StatusBadge status={e.to_stage} label={stageLabel(e.to_stage)} />
              {e.override && (
                <Badge tone="red">
                  <ShieldAlert className="size-3" /> Override
                </Badge>
              )}
            </p>
            <p className="text-xs text-ink-3" title={formatDateTime(e.at)}>
              {formatRelative(e.at)}
            </p>
            {e.reason && <p className="mt-1 text-sm text-ink-2">{e.reason}</p>}
            {e.override && e.unmet.length > 0 && <p className="mt-0.5 text-xs text-ink-3">Unmet: {e.unmet.map((r) => r.label).join(", ")}</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}


const TABS = [
  { value: "overview", label: "Overview" },
  { value: "checklist", label: "Checklist" },
  { value: "activity", label: "Activity" },
  { value: "financing", label: "Financing" },
] as const;

function Fact({ label, children }: { label: string; children: ReactNode }) {
  if (children === null || children === undefined || children === "") return null;
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 text-sm">
      <dt className="text-ink-3">{label}</dt>
      <dd className="text-right font-medium text-ink">{children}</dd>
    </div>
  );
}

/** The few numbers people look for first, kept beside every tab. */
function DealSummary({ o, editable = false }: { o: Opportunity; editable?: boolean }) {
  const { can } = useAuth();
  const [addingCommission, setAddingCommission] = useState(false);
  const { data: prop } = useProperty(o.property_id ?? "");
  const facts = useDealFacts(o.id);
  const gross = (facts.data?.commissions ?? []).reduce((sum, c) => sum + (c.gross ?? 0), 0);
  return (
    <Card>
      <CardHeader title="Deal facts" />
      <CardBody>
        <dl className="divide-y divide-line/70">
          <Fact label="Property type">{prop ? (PROPERTY_TYPE_LABELS[prop.property_type] ?? titleCase(prop.property_type)) : null}</Fact>
          <Fact label="Stage">{stageLabel(o.stage)}</Fact>
          <Fact label="Asking price">{prop?.asking_price != null ? formatCurrency(prop.asking_price) : null}</Fact>
          <Fact label="Our offer">{o.offer_price != null ? formatCurrency(o.offer_price) : null}</Fact>
          <Fact label="Estimated value">{o.estimated_value != null ? formatCurrency(o.estimated_value) : null}</Fact>
          <Fact label="Net operating income">{prop?.noi != null ? formatCurrency(prop.noi) : null}</Fact>
          <Fact label="Cap rate">{o.cap_rate != null ? formatPercent(o.cap_rate, 2) : null}</Fact>
          {can("commissions") && (
            <Fact label="Commission">
              {gross > 0 ? (
                formatCurrency(gross)
              ) : editable ? (
                <button type="button" onClick={() => setAddingCommission(true)} className="font-medium text-accent hover:underline">Add commission</button>
              ) : (
                "Not recorded"
              )}
            </Fact>
          )}
          <Fact label="Due diligence deadline">{o.dd_deadline ? formatDate(o.dd_deadline) : null}</Fact>
          <Fact label="Closing date">{o.closing_date ? formatDate(o.closing_date) : null}</Fact>
          <Fact label="Deal lead">{o.owner_name}</Fact>
        </dl>
      </CardBody>
      {addingCommission && <CommissionDialog id={o.id} open={addingCommission} onOpenChange={setAddingCommission} />}
    </Card>
  );
}

function DealContact({ o }: { o: Opportunity }) {
  if (!o.primary_person_id && !o.primary_organization_id) return null;
  return (
    <Card>
      <CardHeader title="Deal contact" />
      <CardBody className="space-y-1 text-sm">
        {o.primary_person_id && (
          <p>
            <Link href={`/people/${o.primary_person_id}`} className="font-medium text-ink hover:text-accent hover:underline">
              {o.primary_person_label ?? "Contact"}
            </Link>
          </p>
        )}
        {o.primary_organization_id && (
          <p className="text-ink-2">
            <Link href={`/organizations/${o.primary_organization_id}`} className="hover:text-accent hover:underline">
              {o.primary_organization_label ?? "Company"}
            </Link>
          </p>
        )}
      </CardBody>
    </Card>
  );
}

/** Checklist tab: finds the deal's contract and shows its diligence checklist, or offers to start one. */
function ChecklistSection({ o, editable }: { o: Opportunity; editable: boolean }) {
  const { can } = useAuth();
  const list = useContractsFor({ opportunity_id: o.id, page_size: 1 });
  const first = list.data?.items?.[0];
  const contract = useContract(first?.id ?? "");
  const [starting, setStarting] = useState(false);

  if (list.isLoading || (first && contract.isLoading)) return <Skeleton className="h-48 w-full" />;
  return (
    <div className="space-y-5">
      <DealFactsCard opportunityId={o.id} editable={editable} parts={["tenancy"]} />
      {first && contract.data ? (
        <DDTab contract={contract.data} />
      ) : (
        <Card>
          <EmptyState
            title="No checklist yet"
            description="Pick the property and lease type to start the diligence checklist for this deal."
            action={
              can("contracts", "create") ? (
                <Button variant="primary" onClick={() => setStarting(true)}>
                  Start checklist
                </Button>
              ) : undefined
            }
          />
        </Card>
      )}
      <StartChecklistDialog open={starting} onOpenChange={setStarting} deal={o} />
    </div>
  );
}

function OpportunityDetail({ id }: { id: string }) {
  const router = useRouter();
  const url = useUrlState();
  const { can } = useAuth();
  const { data: o, isLoading, error } = useOpportunity(id);
  const { data: stageEvents } = useStageEvents(id);
  const remove = useDeleteOpportunity();
  const [moveTo, setMoveTo] = useState<Stage | null>(null);
  const [editing, setEditing] = useState(false);
  const [creatingLoi, setCreatingLoi] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const raw = url.get("tab") ?? "overview";
  const tab = (["overview", "checklist", "activity", "financing", "documents", "emails"] as string[]).includes(raw) ? raw : "overview";

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-10 w-80" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (error || !o) {
    return <EmptyState title="Deal not found" description={errorMessage(error)} action={<Link href="/pipeline"><Button>Back to deals</Button></Link>} />;
  }

  const editable = can("pipeline", "edit") && o.stage !== "closed";
  // Resuming goes back to the stage the deal was in when it was set aside.
  const setAside = (stageEvents ?? []).filter((e) => e.to_stage === "dead").sort((a, b) => b.at.localeCompare(a.at))[0]?.from_stage;
  const resumeTo: Stage = setAside && !["dead", "nurture", "closed"].includes(setAside) ? setAside : "sourced";
  // A deal moves one step at a time: the menu offers only the next stage and the one before.
  const step = ACTIVE_STAGES.indexOf(o.stage);
  const forward: Stage = step >= 0 ? PROGRESSION[step + 1] : "sourced";
  const back: Stage | null = step > 0 ? ACTIVE_STAGES[step - 1] : null;
  const overdue = !!o.next_action_at && isOverdue(o.next_action_at);
  const setTab = (t: string) => url.set({ tab: t === "overview" ? null : t });
  const place = [o.property_label, o.property_city, o.property_state].filter(Boolean).join(", ");

  const doDelete = () =>
    remove.mutate(id, {
      onSuccess: () => router.replace("/pipeline"),
    });

  return (
    <>
      <Link href="/pipeline" className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-ink-2 hover:text-ink">
        <ChevronLeft className="size-4" /> All deals
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="break-words motion-safe:animate-page-in text-[34px] font-semibold leading-tight tracking-tight text-ink">{o.title}</h1>
          {place && (
            <p className="mt-1 flex items-center gap-1.5 text-sm text-ink-2">
              <MapPin className="size-4 text-ink-3" />
              {o.property_id ? (
                <Link href={`/properties/${o.property_id}`} className="hover:text-accent hover:underline">
                  {place}
                </Link>
              ) : (
                place
              )}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          {editable && can("offers", "create") && o.stage !== "dead" && o.stage !== "nurture" && (
            <Button variant="primary" onClick={() => setCreatingLoi(true)}>
              <FileSignature /> Create LOI
            </Button>
          )}
          <StatusBadge status={o.stage} label={stageLabel(o.stage)} />
          {editable && o.stage === "dead" && (
            <Button variant="primary" onClick={() => setMoveTo(resumeTo)}>
              Resume deal
            </Button>
          )}
          {editable && (
            <Menu>
              <MenuTrigger asChild>
                <Button size="icon" aria-label="More actions">
                  <MoreHorizontal />
                </Button>
              </MenuTrigger>
              <MenuContent width={230}>
                <MenuItem onSelect={() => setEditing(true)}>Edit deal</MenuItem>
                <MenuSeparator />
                {o.stage !== "dead" && (
                  <>
                    <MenuItem onSelect={() => setMoveTo(forward)}>Move to {stageLabel(forward).toLowerCase()}</MenuItem>
                    {back && <MenuItem onSelect={() => setMoveTo(back)}>Back to {stageLabel(back).toLowerCase()}</MenuItem>}
                    <MenuSeparator />
                  </>
                )}
                {o.stage !== "dead" && (
                  <MenuItem destructive onSelect={() => setMoveTo("dead")}>
                    Mark not pursuing
                  </MenuItem>
                )}
                {can("pipeline", "delete") && o.stage !== "dead" && (
                  <>
                    <MenuSeparator />
                    <MenuItem icon={<Trash2 />} destructive onSelect={() => setDeleting(true)}>
                      Delete deal
                    </MenuItem>
                  </>
                )}
              </MenuContent>
            </Menu>
          )}
        </div>
      </div>

      {o.next_action && (
        <p className="mt-3 text-sm">
          <span className="text-ink-3">Next step</span> <span className="ml-1 font-semibold text-ink">{o.next_action}</span>
          {o.next_action_at && <span className={cn("ml-2", overdue ? "font-medium text-negative" : "text-ink-3")}>Due {formatDate(o.next_action_at)}</span>}
        </p>
      )}

      <div className="scrollbar-none mt-5 flex items-end justify-between gap-6 overflow-x-auto shadow-[inset_0_-1px_0_rgb(var(--line))]">
        <nav className="flex shrink-0 gap-6" aria-label="Deal sections">
          {TABS.map((t) => (
            <button
              key={t.value}
              onClick={() => setTab(t.value)}
              aria-current={tab === t.value ? "page" : undefined}
              className={cn(
                "whitespace-nowrap border-b-2 pb-2.5 text-[15px] font-medium transition-colors",
                tab === t.value ? "border-accent text-accent" : "border-transparent text-ink-2 hover:text-ink",
              )}
            >
              {t.label}
            </button>
          ))}
        </nav>
        <div className="mb-2.5 flex shrink-0 gap-5 whitespace-nowrap text-sm">
          {can("documents") && (
            <button onClick={() => setTab("documents")} className={cn("font-medium hover:text-ink", tab === "documents" ? "text-accent" : "text-ink-2")}>
              Documents
            </button>
          )}
          {can("outreach") && (
            <button onClick={() => setTab("emails")} className={cn("font-medium hover:text-ink", tab === "emails" ? "text-accent" : "text-ink-2")}>
              Email threads
            </button>
          )}
        </div>
      </div>

      {o.stage === "dead" && (
        <div className="mt-5 rounded-md border border-negative/30 bg-negative-soft px-4 py-3 text-sm">
          <p className="font-medium text-negative">
            Not pursuing · {o.dead_reason ? DEAD_REASON_LABELS[o.dead_reason] : "No reason given"}
            {o.price_gap != null && ` · price gap ${formatCurrency(o.price_gap)}`}
            {o.dead_at && <span className="font-normal text-ink-3"> · {formatDate(o.dead_at)}</span>}
          </p>
          {o.dead_notes && <p className="mt-0.5 text-ink-2">{o.dead_notes}</p>}
          <p className="mt-1 text-xs text-ink-3">Resume this deal any time. Its history comes back with it.</p>
        </div>
      )}
      <PurchaseCheckBar o={o} />
      {o.stage === "nurture" && (
        <div className="mt-5 rounded-md border border-caution/30 bg-caution-soft px-4 py-3 text-sm">
          <p className="font-medium text-caution">
            Keeping warm · next touch {formatDate(o.next_touch_on)}
            {o.nurture_cadence_days ? ` · every ${o.nurture_cadence_days} days` : ""}
          </p>
        </div>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-6">
          {tab === "overview" && (
            <>
              <Card>
                <CardHeader title="Offer" actions={editable && <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>Edit</Button>} />
                <CardBody>
                  <div className="grid grid-cols-1 divide-y divide-line rounded-md border border-line sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                    {[
                      ["Owner's price", o.price_expectation],
                      ["Our offer", o.offer_price],
                      ["Difference", o.price_expectation != null && o.offer_price != null ? o.offer_price - o.price_expectation : null],
                    ].map(([label, value]) => (
                      <div key={label as string} className="px-4 py-3">
                        <p className="text-xs text-ink-3">{label}</p>
                        <p className="mt-0.5 text-2xl font-semibold tabular text-ink">{value != null ? formatCurrency(value as number) : "Not set"}</p>
                      </div>
                    ))}
                  </div>
                  {o.response_due_at && (
                    <p className="mt-3 text-sm text-ink-2">
                      Response due{" "}
                      <span className={cn("font-medium", isOverdue(o.response_due_at) && o.stage === "offer" ? "text-negative" : "text-ink")}>
                        {formatDate(o.response_due_at)}
                      </span>
                    </p>
                  )}
                </CardBody>
              </Card>
              <NextGate o={o} onMove={setMoveTo} />
              {can("documents") && <RecordDocuments entityType="opportunity" entityId={id} />}
              {(o.notes || o.underwriting_notes || o.research_notes) && (
                <Card>
                  <CardHeader title="Notes" />
                  <CardBody className="space-y-3 text-sm">
                    {[o.notes, o.underwriting_notes, o.research_notes].filter(Boolean).map((n, i) => (
                      <p key={i} className="whitespace-pre-wrap text-ink-2">
                        {n}
                      </p>
                    ))}
                  </CardBody>
                </Card>
              )}
              {editable && o.stage !== "dead" && (
                <div>
                  <Button onClick={() => setMoveTo("dead")}>Mark not pursuing</Button>
                </div>
              )}
            </>
          )}

          {tab === "checklist" && <ChecklistSection o={o} editable={editable} />}

          {tab === "activity" && (
            <>
              {can("outreach") && <RecordInteractions filter={{ opportunity_id: id }} emailImport={{ links: { opportunity_id: id, property_id: o.property_id ?? undefined }, document: { entity_type: "opportunity", entity_id: id } }} />}
              {can("contracts") && <RecordCriticalDates relatedType="opportunity" relatedId={id} />}
              <Card>
                <CardHeader title="Stage history" description="Every move, with who made it and why." />
                <CardBody>
                  <StageHistory id={id} />
                </CardBody>
              </Card>
              <Card>
                <CardHeader title="Everything that happened" />
                <CardBody>
                  <RecordTimeline entityType="opportunity" entityId={id} />
                </CardBody>
              </Card>
            </>
          )}

          {tab === "financing" &&
            (o.property_id ? (
              <PropertyDebtTab propertyId={o.property_id} />
            ) : (
              <Card>
                <EmptyState title="No property linked" description="Link this deal to a property to track its financing." />
              </Card>
            ))}

          {tab === "documents" && can("documents") && <RecordDocuments entityType="opportunity" entityId={id} />}
          {tab === "emails" && can("documents") && <DealGmailCard opportunityId={id} seller={o.primary_person_label} />}
          {tab === "emails" && can("outreach") && <RecordInteractions filter={{ opportunity_id: id }} emailImport={{ links: { opportunity_id: id, property_id: o.property_id ?? undefined }, document: { entity_type: "opportunity", entity_id: id } }} />}
        </div>

        <aside className="space-y-6">
          <DealSummary o={o} editable={editable} />
          <DealContact o={o} />
          {editable && (
            <button onClick={() => setEditing(true)} className="text-sm font-medium text-accent hover:underline">
              Edit deal details
            </button>
          )}
        </aside>
      </div>

      <MoveStageDialog open={!!moveTo} onOpenChange={(v) => !v && setMoveTo(null)} opportunity={o} toStage={moveTo} />
      {editable && creatingLoi && <QuickLoiDialog open={creatingLoi} onOpenChange={setCreatingLoi} deal={o} seller={o.primary_person_label} />}
      {editable && <OpportunityEditSheet open={editing} onOpenChange={setEditing} opportunity={o} />}
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete this deal?"
        description="Deleting is not normal workflow. Mark it not pursuing instead so it can be resumed later. The record is kept for audit."
        confirmLabel="Delete"
        destructive
        loading={remove.isPending}
        onConfirm={doDelete}
      />
    </>
  );
}

export default function OpportunityPage({ params }: { params: { id: string } }) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <OpportunityDetail id={params.id} />
    </Suspense>
  );
}
