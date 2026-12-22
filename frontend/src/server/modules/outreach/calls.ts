/**
 * Call queue: assigned calls (caller, buyer, listing, when). Order: overdue callbacks, overdue calls, due today, later.
 * Logging a result writes the interaction, closes the assignment and, for a callback date, books the callback.
 */
import { and, asc, eq, inArray, isNotNull, isNull, sql, type SQL } from "drizzle-orm";

import * as audit from "../../common/audit";
import type { CurrentUser } from "../../core/deps";
import { HttpError } from "../../core/http";
import { utcnow } from "../../core/security";
import type { Db } from "../../db";
import { insert, patch, raw } from "../../db/orm";
import * as compliance from "../compliance/service";
import { people } from "../contacts/schema";
import { properties } from "../properties/schema";
import { dayBounds, userNames } from "../tasks/service";
import { callAssignments, interactions, type CallAssignment } from "./schema";
import type { CallAssign, CallLog, CallUpdate, EmailSent } from "./schemas";
import { logInteraction } from "./service";
import * as interests from "../buybox/interests";
import { propertyInterests } from "../buybox/schema";

const ENTITY = "call_assignment";
const DAY = 86_400_000;

/**
 * 30 day cadence. Touch days 0, 3 or 4, 10, 15, 24 and 30. At most three calls and two emails, one touch a day.
 * After no answer the next touch is a call on day 3; after a voicemail it is the relevance email on day 4.
 * One email is kept for the close-the-loop email on day 30. A conversation, pass, wrong number or do-not-call ends the run;
 * a booked callback keeps the run and picks it up again if the callback goes unanswered.
 */
export const CADENCE_DAYS = [0, 3, 10, 15, 24, 30] as const;
export const MAX_CALLS = 3;
export const MAX_EMAILS = 2;
const CONTINUE = new Set(["no_answer", "voicemail", "gatekeeper"]);
export const TEMPLATE_LABELS: Record<string, string> = {
  voicemail: "Voicemail", relevance: "Relevance email", close_loop: "Close-the-loop email", live_pass: "Live pass script",
};

/** First free day at or after `due` with no other open touch for this person (one touch a day). */
async function nextFreeDay(db: Db, personId: string, due: Date): Promise<Date> {
  let d = due;
  for (let i = 0; i < 30; i++) {
    const [s, e] = dayBounds(d);
    const [hit] = await db
      .select({ id: callAssignments.id })
      .from(callAssignments)
      .where(and(buildWhere({ person_id: personId }), sql`${callAssignments.due_at} >= ${s.toISOString()}::timestamptz`, sql`${callAssignments.due_at} < ${e.toISOString()}::timestamptz`))
      .limit(1);
    if (!hit) return d;
    d = new Date(d.getTime() + DAY);
  }
  return d;
}

const HELD_LISTING = new Set(["under_contract", "sold", "withdrawn"]);
const ymd = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Recheck before each touch. A touch is paused when the buyer replied or a number proved wrong since the run started
 * (or was resumed), the buyer opted out of that channel, the listing is on hold, or the buyer is already queued earlier.
 */
export async function pauseReasons(db: Db, rows: CallAssignment[], blocked: Map<string, string[]>): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  const open = rows.filter((r) => r.status === "open");
  if (!open.length) return out;
  const pids = [...new Set(open.map((r) => r.person_id))];
  const prids = [...new Set(open.map((r) => r.property_id).filter((x): x is string => !!x))];
  const events = await db
    .select({ person_id: interactions.person_id, direction: interactions.direction, disposition: interactions.disposition, at: interactions.occurred_at })
    .from(interactions)
    .where(and(isNull(interactions.deleted_at), inArray(interactions.person_id, pids), sql`(${interactions.direction} = 'inbound' or ${interactions.disposition} = 'wrong_number')`));
  const lists = prids.length
    ? await db.select({ id: properties.id, paused: properties.outreach_paused_at, why: properties.outreach_pause_reason, status: properties.listing_status }).from(properties).where(inArray(properties.id, prids))
    : [];
  const listing = new Map(lists.map((l) => [l.id, l]));
  const queued = await db
    .select({ id: callAssignments.id, person_id: callAssignments.person_id, due_at: callAssignments.due_at, kind: callAssignments.kind, caller_id: callAssignments.caller_id })
    .from(callAssignments)
    .where(and(buildWhere({}), inArray(callAssignments.person_id, pids)));
  const callers = await userNames(db, queued.map((q) => q.caller_id));
  for (const r of open) {
    const why: string[] = [];
    const since = Math.max((r.cadence_started_at ?? r.created_at).getTime(), r.resumed_at?.getTime() ?? 0);
    const mine = events.filter((e) => e.person_id === r.person_id && e.at.getTime() > since);
    const reply = mine.filter((e) => e.direction === "inbound").sort((a, b) => b.at.getTime() - a.at.getTime())[0];
    if (reply) why.push(`Replied on ${ymd(reply.at)}`);
    const wrong = mine.find((e) => e.disposition === "wrong_number");
    if (wrong && r.kind !== "email") why.push(`Wrong number on ${ymd(wrong.at)}`);
    for (const b of blocked.get(r.person_id) ?? []) {
      // Only the touch's own channel counts: a stop on texts or email leaves calls open, and the other way round.
      const re = r.kind === "email" ? /^(Opted out on email|Email )/ : /^(Asked not to be called|Opted out on phone|Phone )/;
      if (re.test(b)) why.push(b);
    }
    const l = r.property_id ? listing.get(r.property_id) : undefined;
    if (l?.paused) why.push(`Listing paused: ${l.why ?? "no reason"}`);
    else if (l && HELD_LISTING.has(l.status)) why.push(`Listing is ${l.status.replace("_", " ")}`);
    const earlier = queued.find((q) => q.person_id === r.person_id && q.id !== r.id && (q.due_at < r.due_at || (q.due_at.getTime() === r.due_at.getTime() && q.id < r.id)));
    if (earlier) why.push(`Already queued: ${earlier.kind} ${earlier.caller_id ? `with ${callers.get(earlier.caller_id)} ` : ""}on ${ymd(earlier.due_at)}`);
    if (why.length) out.set(r.id, why);
  }
  return out;
}

async function assertNotPaused(db: Db, r: CallAssignment) {
  const why = (await pauseReasons(db, [r], new Map([[r.person_id, await compliance.personSuppressionReasons(db, r.person_id)]]))).get(r.id);
  if (why?.length) throw new HttpError(422, `This touch is paused: ${why.join("; ")}`);
}

/** Book the cadence's next touch after `r` closed with `outcome`. Returns the new touch, or null when the run ends. */
async function scheduleNext(db: Db, r: CallAssignment, outcome: string, actor: CurrentUser): Promise<CallAssignment | null> {
  if (!r.cadence_id || !CONTINUE.has(outcome)) return null;
  const done = await db
    .select({ kind: callAssignments.kind })
    .from(callAssignments)
    .where(and(isNull(callAssignments.deleted_at), eq(callAssignments.cadence_id, r.cadence_id), eq(callAssignments.status, "done")));
  const calls = done.filter((d) => d.kind !== "email").length;
  const emails = done.length - calls;
  const left = Math.max(0, MAX_CALLS - calls) + Math.max(0, MAX_EMAILS - emails);
  const step = (r.cadence_step ?? 0) + 1;
  if (!left || step >= CADENCE_DAYS.length) return null;
  let kind: "call" | "email";
  let template: string | null = null;
  let toStep = step;
  if (left === 1) {
    // Last touch: the close-the-loop email on day 30 (a call if the emails are used up).
    kind = emails < MAX_EMAILS ? "email" : "call";
    template = kind === "email" ? "close_loop" : null;
    toStep = CADENCE_DAYS.length - 1;
  } else if ((outcome === "voicemail" || calls >= MAX_CALLS) && emails < MAX_EMAILS - 1) {
    kind = "email";
    template = "relevance";
  } else if (calls < MAX_CALLS) {
    kind = "call";
  } else {
    kind = "email";
    template = "close_loop";
    toStep = CADENCE_DAYS.length - 1;
  }
  const start = (r.cadence_started_at ?? r.created_at).getTime();
  const offset = CADENCE_DAYS[toStep] + (toStep === 1 && outcome === "voicemail" ? 1 : 0);
  let due = new Date(start + offset * DAY);
  const now = utcnow();
  if (due <= now) due = new Date(now.getTime() + DAY);
  due = await nextFreeDay(db, r.person_id, due);
  return insert(db, callAssignments, {
    caller_id: r.caller_id ?? actor.id, person_id: r.person_id, property_id: r.property_id, kind, status: "open", due_at: due,
    notes: null, cadence_id: r.cadence_id, cadence_step: toStep, cadence_started_at: r.cadence_started_at, resumed_at: r.resumed_at, template,
    created_by_id: actor.id, updated_by_id: actor.id,
  } as never);
}

export interface CallFilters {
  caller_id?: string;
  unassigned?: boolean;
  person_id?: string;
  property_id?: string;
  status?: string[];
}

export function buildWhere(f: CallFilters): SQL | undefined {
  return and(
    isNull(callAssignments.deleted_at),
    f.caller_id ? eq(callAssignments.caller_id, f.caller_id) : undefined,
    f.unassigned ? isNull(callAssignments.caller_id) : undefined,
    f.person_id ? eq(callAssignments.person_id, f.person_id) : undefined,
    f.property_id ? eq(callAssignments.property_id, f.property_id) : undefined,
    inArray(callAssignments.status, f.status?.length ? f.status : ["open"]),
  );
}

export async function get(db: Db, id: string): Promise<CallAssignment> {
  const [r] = await db.select().from(callAssignments).where(and(eq(callAssignments.id, id), isNull(callAssignments.deleted_at)));
  if (!r) throw new HttpError(404, "Call not found");
  return r;
}

/** 0 overdue callback, 1 overdue call, 2 due today, 3 later, 4 closed. */
function bucket(r: CallAssignment, now: Date, endOfDay: Date): number {
  if (r.status !== "open") return 4;
  if (r.due_at < now) return r.kind === "callback" ? 0 : 1;
  return r.due_at < endOfDay ? 2 : 3;
}
const BUCKET_LABELS = ["Overdue callback", "Overdue", "Today", "Upcoming", "Closed"];

export async function toOuts(db: Db, rows: CallAssignment[]) {
  const now = utcnow();
  const [, endOfDay] = dayBounds(now);
  const pids = [...new Set(rows.map((r) => r.person_id))];
  const prids = [...new Set(rows.map((r) => r.property_id).filter((x): x is string => !!x))];
  const ps = pids.length
    ? await db.select({ id: people.id, n: people.full_name, phone: people.primary_phone }).from(people).where(inArray(people.id, pids))
    : [];
  const prs = prids.length
    ? await db.select({ id: properties.id, n: properties.name, a: properties.address_line, c: properties.city }).from(properties).where(inArray(properties.id, prids))
    : [];
  const users = await userNames(db, rows.map((r) => r.caller_id));
  const person = new Map(ps.map((p) => [p.id, p]));
  const prop = new Map(prs.map((p) => [p.id, [p.n || p.a, p.c].filter(Boolean).join(", ")]));
  const blocked = new Map<string, string[]>();
  for (const id of pids) blocked.set(id, await compliance.personSuppressionReasons(db, id));
  const paused = await pauseReasons(db, rows, blocked);
  return rows
    .map((r) => {
      const b = bucket(r, now, endOfDay);
      return {
        ...r,
        bucket: b,
        bucket_label: BUCKET_LABELS[b],
        overdue: b <= 1,
        person_name: person.get(r.person_id)?.n ?? null,
        phone: person.get(r.person_id)?.phone ?? null,
        property_label: r.property_id ? prop.get(r.property_id) ?? null : null,
        caller_name: r.caller_id ? users.get(r.caller_id) ?? null : null,
        cadence_day: r.cadence_id && r.cadence_started_at ? Math.max(0, Math.round((r.due_at.getTime() - r.cadence_started_at.getTime()) / DAY)) : null,
        template_label: r.template ? TEMPLATE_LABELS[r.template] ?? r.template : null,
        blocked_reasons: blocked.get(r.person_id) ?? [],
        paused_reasons: paused.get(r.id) ?? [],
      };
    })
    .sort((a, b) => a.bucket - b.bucket || a.due_at.getTime() - b.due_at.getTime());
}

export async function list(db: Db, f: CallFilters) {
  const rows = await db.select().from(callAssignments).where(buildWhere(f)).orderBy(asc(callAssignments.due_at)).limit(1000);
  const out = await toOuts(db, rows);
  const counts = { overdue_callbacks: 0, overdue: 0, today: 0, upcoming: 0 };
  for (const r of out) {
    if (r.bucket === 0) counts.overdue_callbacks++;
    else if (r.bucket === 1) counts.overdue++;
    else if (r.bucket === 2) counts.today++;
    else if (r.bucket === 3) counts.upcoming++;
  }
  return { items: out, counts };
}

/** Assign one caller to call several buyers (optionally about one listing). Skips buyers who already have that open call. */
export async function assign(db: Db, data: CallAssign, actor: CurrentUser) {
  const existing = await db
    .select({ person_id: callAssignments.person_id })
    .from(callAssignments)
    .where(
      and(
        buildWhere({ property_id: data.property_id ?? undefined }),
        inArray(callAssignments.person_id, data.person_ids),
        data.property_id ? undefined : isNull(callAssignments.property_id),
      ),
    );
  const skip = new Set(existing.map((e) => e.person_id));
  const dnc = await db
    .select({ id: people.id })
    .from(people)
    .where(and(inArray(people.id, data.person_ids), isNotNull(people.do_not_call_at)));
  for (const d of dnc) skip.add(d.id);
  const made: CallAssignment[] = [];
  const cadence = data.cadence && data.kind === "call";
  for (const pid of new Set(data.person_ids)) {
    if (skip.has(pid)) continue;
    made.push(
      await insert(db, callAssignments, {
        caller_id: data.caller_id ?? null, person_id: pid, property_id: data.property_id ?? null, kind: data.kind, status: "open",
        due_at: data.due_at, notes: data.notes ?? null, created_by_id: actor.id, updated_by_id: actor.id,
        ...(cadence ? { cadence_id: crypto.randomUUID(), cadence_step: 0, cadence_started_at: data.due_at } : {}),
      } as never),
    );
  }
  if (made.length) {
    const callers = await userNames(db, [data.caller_id]);
    await audit.record(db, {
      actor, action: "call.assigned", entity_type: ENTITY, entity_id: made[0].id,
      summary: `${made.length} call${made.length === 1 ? "" : "s"} assigned to ${data.caller_id ? callers.get(data.caller_id) : "nobody yet"}`,
      ip_address: actor.ip_address,
    });
  }
  await db.commit();
  return { created: made.length, skipped: skip.size, do_not_call: dnc.length };
}

export async function update(db: Db, r: CallAssignment, data: CallUpdate, actor: CurrentUser): Promise<CallAssignment> {
  if (r.status !== "open") throw new HttpError(422, "This call is already closed");
  const { resume, ...rest } = data;
  const values: Record<string, unknown> = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
  if (resume) values.resumed_at = utcnow();
  const changes = audit.diff(r, values);
  if (!Object.keys(changes).length) return r;
  if (values.status === "cancelled") values.completed_at = utcnow();
  await patch(db, callAssignments, r, { ...values, updated_by_id: actor.id } as never);
  await audit.record(db, {
    actor, action: values.status === "cancelled" ? "call.cancelled" : resume ? "call.resumed" : "call.updated", entity_type: ENTITY, entity_id: r.id, changes, ip_address: actor.ip_address,
  });
  await db.commit();
  return r;
}

/** Log the call's result: interaction on the buyer (and listing), close this call, book a callback if one was given. */
export async function logResult(db: Db, r: CallAssignment, data: CallLog, actor: CurrentUser) {
  if (r.status !== "open") throw new HttpError(422, "This call is already closed");
  if (r.kind === "email") throw new HttpError(422, "This touch is an email: mark it sent instead");
  await assertNotPaused(db, r);
  if (data.callback_at && data.callback_at <= utcnow()) throw new HttpError(422, "Pick a callback time in the future");
  if (data.disposition === "do_not_call" && data.callback_at) throw new HttpError(422, "A buyer who asked not to be called gets no callback");
  // "Not interested" on a listing call is a pass on that listing; the buyer stays open for others.
  const interest = data.interest_status ?? (data.disposition === "not_interested" && r.property_id ? "passed" : null);
  if (interest && !r.property_id) throw new HttpError(422, "This call is not about a listing");
  if (interest === "passed" && !data.pass_reason) throw new HttpError(422, "Say why the buyer passed on this listing");
  const callback = data.disposition === "callback" || !!data.callback_at;
  if (callback && !data.callback_at) throw new HttpError(422, "Pick when to call back");
  const it = await logInteraction(
    db,
    {
      channel: "call", direction: "outbound", person_id: r.person_id, property_id: r.property_id, disposition: data.disposition,
      summary: data.summary ?? null, duration_seconds: data.duration_seconds ?? null,
      // The call queue owns the follow-up: close the interaction's loop instead of creating a second task.
      loop_closed: true,
      closed_reason: callback ? `Callback booked in the call queue` : "Logged from the call queue",
    },
    actor,
  );
  await patch(db, callAssignments, r, { status: "done", completed_at: utcnow(), interaction_id: it.id, outcome: data.disposition, updated_by_id: actor.id } as never);
  let next: CallAssignment | null = null;
  if (callback && data.callback_at) {
    // The callback keeps the cadence: if it goes unanswered the run carries on from the same step.
    next = await insert(db, callAssignments, {
      caller_id: r.caller_id ?? actor.id, person_id: r.person_id, property_id: r.property_id, kind: "callback", status: "open",
      due_at: data.callback_at, notes: data.summary ?? null, created_by_id: actor.id, updated_by_id: actor.id,
      cadence_id: r.cadence_id, cadence_step: r.cadence_step, cadence_started_at: r.cadence_started_at, resumed_at: r.resumed_at,
    } as never);
  } else if (interest !== "passed") {
    next = await scheduleNext(db, r, data.disposition, actor);
  }
  if (interest && r.property_id) {
    await interests.upsert(
      db,
      { property_id: r.property_id, person_id: r.person_id, status: interest, pass_reason: interest === "passed" ? data.pass_reason : null, pass_notes: data.pass_notes ?? null },
      actor,
    );
  } else if (r.property_id && ["connected", "callback", "information_requested", "offer_requested", "voicemail"].includes(data.disposition)) {
    // First touch on a listing marks the buyer as contacted, without overwriting a further stage.
    const [cur] = await db
      .select({ s: propertyInterests.status })
      .from(propertyInterests)
      .where(and(eq(propertyInterests.property_id, r.property_id), eq(propertyInterests.person_id, r.person_id), isNull(propertyInterests.deleted_at)));
    if (!cur || cur.s === "suggested") await interests.upsert(db, { property_id: r.property_id, person_id: r.person_id, status: "contacted" }, actor);
  }
  await audit.record(db, {
    actor, action: "call.logged", entity_type: ENTITY, entity_id: r.id,
    summary: `Call logged: ${data.disposition}${next ? (next.kind === "callback" ? ", callback booked" : `, next ${next.kind} booked`) : ""}`,
    ip_address: actor.ip_address,
  });
  await db.commit();
  return { interaction_id: it.id, callback_id: next?.kind === "callback" ? next.id : null, next_id: next?.id ?? null, next_kind: next?.kind ?? null, next_due_at: next?.due_at ?? null };
}

/** Mark a cadence email as sent: logs the outbound email (compliance-checked) and books the next touch. */
export async function emailSent(db: Db, r: CallAssignment, data: EmailSent, actor: CurrentUser) {
  if (r.status !== "open") throw new HttpError(422, "This touch is already closed");
  if (r.kind !== "email") throw new HttpError(422, "This touch is a call: log the call result instead");
  await assertNotPaused(db, r);
  const it = await logInteraction(
    db,
    {
      channel: "email", direction: "outbound", person_id: r.person_id, property_id: r.property_id,
      subject: r.template ? TEMPLATE_LABELS[r.template] ?? null : null, summary: data.summary ?? null,
      loop_closed: true, closed_reason: "Sent from the call queue",
    } as never,
    actor,
  );
  await patch(db, callAssignments, r, { status: "done", completed_at: utcnow(), interaction_id: it.id, outcome: "sent", updated_by_id: actor.id } as never);
  // A sent email is never answered on the spot: the run goes on as after an unanswered call.
  const next = await scheduleNext(db, r, "no_answer", actor);
  await audit.record(db, {
    actor, action: "call.email_sent", entity_type: ENTITY, entity_id: r.id,
    summary: `${r.template ? TEMPLATE_LABELS[r.template] : "Email"} sent${next ? `, next ${next.kind} booked` : ""}`, ip_address: actor.ip_address,
  });
  await db.commit();
  return { interaction_id: it.id, next_id: next?.id ?? null, next_kind: next?.kind ?? null, next_due_at: next?.due_at ?? null };
}

// --------------------------------------------------------------------------- manager dashboard

const CONNECTS = sql.raw(`('connected','callback','information_requested','offer_requested','not_interested','do_not_call')`);

/** Calls, connects, qualified buyers, overdue, offers and closings: by caller and by listing, for a date range. */
export async function dashboard(db: Db, start: Date, end: Date) {
  const now = utcnow().toISOString();
  const S = start.toISOString(), E = end.toISOString();
  const byCaller = await raw<Record<string, any>>(db, sql`
    with c as (
      select logged_by_id as uid, count(*)::int as calls,
             count(*) filter (where disposition in ${CONNECTS})::int as connects,
             count(distinct person_id) filter (where disposition in ${CONNECTS})::int as people_reached,
             count(*) filter (where disposition = 'do_not_call')::int as do_not_call
      from interactions
      where deleted_at is null and channel = 'call' and direction = 'outbound' and occurred_at >= ${S}::timestamptz and occurred_at < ${E}::timestamptz
      group by logged_by_id
    ), q as (
      select i.logged_by_id as uid, count(distinct i.person_id)::int as qualified
      from interactions i join people p on p.id = i.person_id
      where i.deleted_at is null and i.channel = 'call' and i.occurred_at >= ${S}::timestamptz and i.occurred_at < ${E}::timestamptz and p.buyer_qualified
      group by i.logged_by_id
    ), o as (
      select caller_id as uid,
             count(*) filter (where status = 'open' and due_at < ${now}::timestamptz)::int as overdue,
             count(*) filter (where status = 'open' and due_at < ${now}::timestamptz and kind = 'callback')::int as overdue_callbacks,
             count(*) filter (where status = 'open')::int as open_calls
      from call_assignments where deleted_at is null group by caller_id
    ), f as (
      select created_by_id as uid, count(*)::int as offers
      from offers where deleted_at is null and created_at >= ${S}::timestamptz and created_at < ${E}::timestamptz and version = 1
      group by created_by_id
    ), cl as (
      select op.owner_id as uid, count(*)::int as closings
      from closings x join opportunities op on op.id = x.opportunity_id
      where x.deleted_at is null and x.created_at >= ${S}::timestamptz and x.created_at < ${E}::timestamptz
      group by op.owner_id
    )
    select u.id, u.full_name,
           coalesce(c.calls,0) calls, coalesce(c.connects,0) connects, coalesce(c.people_reached,0) people_reached,
           coalesce(c.do_not_call,0) do_not_call, coalesce(q.qualified,0) qualified,
           coalesce(o.overdue,0) overdue, coalesce(o.overdue_callbacks,0) overdue_callbacks, coalesce(o.open_calls,0) open_calls,
           coalesce(f.offers,0) offers, coalesce(cl.closings,0) closings
    from users u
    left join c on c.uid = u.id left join q on q.uid = u.id left join o on o.uid = u.id
    left join f on f.uid = u.id left join cl on cl.uid = u.id
    where u.deleted_at is null and (c.uid is not null or o.uid is not null or f.uid is not null or cl.uid is not null)
    order by coalesce(c.calls,0) desc, u.full_name`);

  const byListing = await raw<Record<string, any>>(db, sql`
    with c as (
      select property_id as pid, count(*)::int as calls, count(*) filter (where disposition in ${CONNECTS})::int as connects
      from interactions
      where deleted_at is null and channel = 'call' and property_id is not null and occurred_at >= ${S}::timestamptz and occurred_at < ${E}::timestamptz
      group by property_id
    ), b as (
      select property_id as pid,
             count(*)::int as buyers,
             count(*) filter (where status in ('interested','touring','offer'))::int as interested,
             count(*) filter (where status = 'touring' or tour_status in ('booked','done'))::int as tours,
             count(*) filter (where status = 'passed')::int as passed,
             count(*) filter (where brochure_sent_at is not null)::int as brochures,
             count(*) filter (where nda_signed_at is not null)::int as ndas
      from property_interests where deleted_at is null group by property_id
    ), o as (
      select call_assignments.property_id as pid, count(*) filter (where status = 'open' and due_at < ${now}::timestamptz)::int as overdue
      from call_assignments where deleted_at is null and property_id is not null group by property_id
    ), f as (
      select property_id as pid, count(distinct coalesce(root_offer_id, id))::int as offers,
             bool_or(status = 'accepted') as accepted
      from offers where deleted_at is null group by property_id
    ), cl as (
      select property_id as pid, max(status) as closing_status from closings where deleted_at is null group by property_id
    )
    select p.id, coalesce(p.name, p.address_line) as label, p.city, p.listing_status,
           coalesce(c.calls,0) calls, coalesce(c.connects,0) connects, coalesce(b.buyers,0) buyers, coalesce(b.interested,0) interested,
           coalesce(b.tours,0) tours, coalesce(b.passed,0) passed, coalesce(b.brochures,0) brochures, coalesce(b.ndas,0) ndas,
           coalesce(o.overdue,0) overdue, coalesce(f.offers,0) offers, coalesce(f.accepted,false) accepted, cl.closing_status
    from properties p
    left join c on c.pid = p.id left join b on b.pid = p.id left join o on o.pid = p.id
    left join f on f.pid = p.id left join cl on cl.pid = p.id
    where p.deleted_at is null and (c.pid is not null or b.pid is not null or o.pid is not null or f.pid is not null or p.listing_status <> 'off_market')
    order by coalesce(c.calls,0) desc, label
    limit 300`);

  const sum = (k: string) => byCaller.reduce((t, r) => t + Number(r[k] ?? 0), 0);
  return {
    range: { start, end },
    totals: {
      calls: sum("calls"), connects: sum("connects"), qualified: sum("qualified"), overdue: sum("overdue"),
      overdue_callbacks: sum("overdue_callbacks"), offers: sum("offers"), closings: sum("closings"),
      connect_rate: sum("calls") ? Math.round((sum("connects") / sum("calls")) * 100) : null,
    },
    by_caller: byCaller,
    by_listing: byListing,
  };
}

export const RESULT_TRACKS = ["listing", "buyer_type", "caller", "touch"] as const;
export type ResultTrack = (typeof RESULT_TRACKS)[number];

/**
 * 30 day results review, by track (listing, buyer type, caller, or first call vs follow-up): attempts, connects per
 * attempt, qualified buyers reached, OM requests and OMs sent, and opt-outs.
 */
export async function results(db: Db, start: Date, end: Date, track: ResultTrack) {
  const S = start.toISOString(), E = end.toISOString();
  const trackExpr = {
    listing: sql`coalesce(pr.name, pr.address_line, 'General calls')`,
    buyer_type: sql`coalesce(p.buyer_type, 'unknown')`,
    caller: sql`coalesce(u.full_name, 'Unknown')`,
    touch: sql`case when exists (select 1 from interactions e where e.deleted_at is null and e.channel = 'call' and e.person_id = i.person_id
                 and e.occurred_at < i.occurred_at and (e.property_id is not distinct from i.property_id)) then 'Follow-up call' else 'First call' end`,
  }[track];
  const rows = await raw<Record<string, any>>(db, sql`
    select ${trackExpr} as track,
           count(*)::int as attempts,
           count(*) filter (where i.disposition in ${CONNECTS})::int as connects,
           count(distinct i.person_id)::int as people,
           count(distinct i.person_id) filter (where i.disposition in ${CONNECTS} and p.buyer_qualified)::int as qualified,
           count(*) filter (where i.disposition = 'information_requested')::int as om_requests,
           count(*) filter (where i.disposition = 'offer_requested')::int as offer_requests,
           count(*) filter (where i.disposition = 'do_not_call')::int as opt_outs,
           count(*) filter (where i.disposition = 'not_interested')::int as passes
    from interactions i
    join people p on p.id = i.person_id
    left join properties pr on pr.id = i.property_id
    left join users u on u.id = i.logged_by_id
    where i.deleted_at is null and i.channel = 'call' and i.direction = 'outbound'
      and i.occurred_at >= ${S}::timestamptz and i.occurred_at < ${E}::timestamptz
    group by 1 order by attempts desc`);
  // OMs (brochures) sent in the period, on the same track where it can be told.
  const omExpr = { listing: sql`coalesce(pr.name, pr.address_line)`, buyer_type: sql`coalesce(p.buyer_type, 'unknown')`, caller: null, touch: null }[track];
  const oms = omExpr
    ? await raw<{ track: string; n: number }>(db, sql`
        select ${omExpr} as track, count(*)::int as n from property_interests pi
        join properties pr on pr.id = pi.property_id left join people p on p.id = pi.person_id
        where pi.deleted_at is null and pi.brochure_sent_at >= ${S}::timestamptz and pi.brochure_sent_at < ${E}::timestamptz group by 1`)
    : [];
  const omBy = new Map(oms.map((o) => [o.track, o.n]));
  const [stops] = await raw<{ n: number }>(db, sql`
    select count(*)::int as n from consent_events where event_type = 'opt_out' and occurred_at >= ${S}::timestamptz and occurred_at < ${E}::timestamptz`);
  const items = rows.map((r) => ({
    ...r,
    connect_rate: r.attempts ? Math.round((r.connects / r.attempts) * 1000) / 10 : null,
    oms_sent: omExpr ? omBy.get(r.track) ?? 0 : null,
  }));
  const sum = (k: string) => items.reduce((a, r) => a + (Number((r as Record<string, unknown>)[k]) || 0), 0);
  const attempts = sum("attempts"), connects = sum("connects");
  return {
    track, date_from: S.slice(0, 10), date_to: E.slice(0, 10),
    totals: {
      attempts, connects, connect_rate: attempts ? Math.round((connects / attempts) * 1000) / 10 : null,
      qualified: sum("qualified"), om_requests: sum("om_requests"), offer_requests: sum("offer_requests"),
      oms_sent: oms.reduce((a, o) => a + o.n, 0), opt_outs: sum("opt_outs"), passes: sum("passes"), channel_stops: stops?.n ?? 0,
    },
    items,
  };
}
