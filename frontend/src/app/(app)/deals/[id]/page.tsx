import { and, asc, eq } from "drizzle-orm";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { ContextBar } from "@/components/context-bar";
import { db } from "@/db";
import { getSession } from "@/lib/auth";
import { deals, properties, tasks, users } from "@/db/schema";
import { localDay, present, readableDate } from "@/lib/dates";
import { authorizedDeals } from "@/server/access";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Landing page for a reminder click. The full deal record is built in the Deals module. */
export default async function DealPage({ params }: { params: Promise<{ id: string }> }) {
  // Check the user here as well as in middleware: a layout does not protect the page beneath it.
  const user = await getSession();
  if (!user) redirect("/login");
  const { id } = await params;
  if (!UUID.test(id)) notFound();

  const [deal] = await db
    .select({ id: deals.id, propertyId: properties.id, stage: deals.stage, waitingOn: deals.waiting_on, name: properties.name, city: properties.city, asset: properties.asset_type, lead: users.name })
    .from(deals)
    .innerJoin(properties, eq(properties.id, deals.property_id))
    .leftJoin(users, eq(users.id, deals.owner_id))
    .where(and(eq(deals.id, id), authorizedDeals(user)))
    .limit(1);
  if (!deal) notFound();

  const open = await db
    .select({ id: tasks.id, title: tasks.title, due: tasks.due_on, assignee: users.name })
    .from(tasks)
    .leftJoin(users, eq(users.id, tasks.owner_id))
    // A limited user sees only their own tasks, even on a deal they can open.
    .where(and(eq(tasks.deal_id, deal.id), user.role === "limited" ? eq(tasks.owner_id, user.id) : undefined))
    .orderBy(asc(tasks.due_on));
  const today = localDay();

  return (
    <>
      <ContextBar location={deal.name} />
      <main id="main" tabIndex={-1}>
        <div className="page-head">
          <p className="wv-kicker" style={{ margin: 0 }}><span style={{ width: 24, height: 2, background: "var(--brand)" }} />{present([deal.city, deal.asset])}</p>
          <h1>{deal.name}</h1>
        </div>
        <dl className="record-card">
          <div><dt>Property</dt><dd><Link href={`/properties/${deal.propertyId}`}>{deal.name}</Link></dd></div>
          <div><dt>Stage</dt><dd>{deal.stage}</dd></div>
          <div><dt>Deal lead</dt><dd>{deal.lead ?? "Unassigned"}</dd></div>
          <div><dt>Waiting on</dt><dd>{deal.waitingOn ?? "Nobody"}</dd></div>
          {open.map((t) => (
            <div key={t.id}><dt>{t.title}</dt><dd>{present([t.assignee, t.due && readableDate(t.due, today)])}</dd></div>
          ))}
        </dl>
        <Link href="/" className="back-link">Back to Home</Link>
      </main>
    </>
  );
}
