import { and, asc, eq, inArray } from "drizzle-orm";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { ContextBar } from "@/components/context-bar";
import { db } from "@/db";
import { deals, properties, tasks, users } from "@/db/schema";
import { getSession } from "@/lib/auth";
import { localDay, present, readableDate } from "@/lib/dates";
import { authorizedDeals } from "@/server/access";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Landing page for a property link. The full property record is built in the Property module. */
export default async function PropertyPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await getSession();
  if (!user) redirect("/login");
  const { id } = await params;
  if (!UUID.test(id)) notFound();

  const [property] = await db.select().from(properties).where(eq(properties.id, id)).limit(1);
  if (!property) notFound();

  // Only the deals this user may open; a property with none of them is not shown to them at all.
  const visibleDeals = await db
    .select({ id: deals.id, stage: deals.stage, waitingOn: deals.waiting_on, lead: users.name })
    .from(deals)
    .leftJoin(users, eq(users.id, deals.owner_id))
    .where(and(eq(deals.property_id, property.id), authorizedDeals(user)))
    .orderBy(asc(deals.created_at));
  if (user.role !== "admin" && !visibleDeals.length) notFound();

  const open = visibleDeals.length
    ? await db
        .select({ id: tasks.id, dealId: tasks.deal_id, title: tasks.title, due: tasks.due_on, assignee: users.name })
        .from(tasks)
        .leftJoin(users, eq(users.id, tasks.owner_id))
        .where(and(inArray(tasks.deal_id, visibleDeals.map((d) => d.id)), eq(tasks.status, "open"), user.role === "limited" ? eq(tasks.owner_id, user.id) : undefined))
        .orderBy(asc(tasks.due_on))
    : [];
  const today = localDay();

  return (
    <>
      <ContextBar location={property.name} />
      <main id="main" tabIndex={-1}>
        <div className="page-head">
          <p className="wv-kicker" style={{ margin: 0 }}><span style={{ width: 24, height: 2, background: "var(--brand)" }} />{present([property.city, property.asset_type]) || "Property"}</p>
          <h1>{property.name}</h1>
        </div>

        <h2 className="page-sub">Deals</h2>
        {visibleDeals.length ? (
          <ul className="record-list">
            {visibleDeals.map((d) => (
              <li key={d.id}>
                <Link href={`/deals/${d.id}`}>{d.stage}</Link>
                <small>{present([d.lead && `Deal lead ${d.lead}`, d.waitingOn && `Waiting on ${d.waitingOn}`])}</small>
              </li>
            ))}
          </ul>
        ) : (
          <p className="wv-quiet">No deals on this property yet.</p>
        )}

        <h2 className="page-sub">Open tasks</h2>
        {open.length ? (
          <dl className="record-card">
            {open.map((t) => (
              <div key={t.id}><dt><Link href={`/deals/${t.dealId}`}>{t.title}</Link></dt><dd>{present([t.assignee, t.due && readableDate(t.due, today)])}</dd></div>
            ))}
          </dl>
        ) : (
          <p className="wv-quiet">No open tasks.</p>
        )}
        <Link href="/" className="back-link">Back to Home</Link>
      </main>
    </>
  );
}
