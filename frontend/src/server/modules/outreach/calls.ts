/**
 * Call queue: assigned calls (caller, buyer, listing, when). Order: overdue callbacks, overdue calls, due today, later.
 * Logging a result writes the interaction, closes the assignment and, for a callback date, books the callback.
 */
import { and, asc, eq, inArray, isNotNull, isNull, type SQL } from "drizzle-orm";

import * as audit from "../../common/audit";
import type { CurrentUser } from "../../core/deps";
import { HttpError } from "../../core/http";
import { utcnow } from "../../core/security";
import type { Db } from "../../db";
import { insert, patch } from "../../db/orm";
import * as compliance from "../compliance/service";
import { people } from "../contacts/schema";
import { properties } from "../properties/schema";
import { dayBounds, userNames } from "../tasks/service";
import { callAssignments, type CallAssignment } from "./schema";
import type { CallAssign, CallLog, CallUpdate } from "./schemas";
import { logInteraction } from "./service";
import * as interests from "../buybox/interests";
import { propertyInterests } from "../buybox/schema";

const ENTITY = "call_assignment";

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
        blocked_reasons: blocked.get(r.person_id) ?? [],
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
  for (const pid of new Set(data.person_ids)) {
    if (skip.has(pid)) continue;
    made.push(
      await insert(db, callAssignments, {
        caller_id: data.caller_id ?? null, person_id: pid, property_id: data.property_id ?? null, kind: data.kind, status: "open",
        due_at: data.due_at, notes: data.notes ?? null, created_by_id: actor.id, updated_by_id: actor.id,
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
  const values: Record<string, unknown> = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
  const changes = audit.diff(r, values);
  if (!Object.keys(changes).length) return r;
  if (values.status === "cancelled") values.completed_at = utcnow();
  await patch(db, callAssignments, r, { ...values, updated_by_id: actor.id } as never);
  await audit.record(db, {
    actor, action: values.status === "cancelled" ? "call.cancelled" : "call.updated", entity_type: ENTITY, entity_id: r.id, changes, ip_address: actor.ip_address,
  });
  await db.commit();
  return r;
}

/** Log the call's result: interaction on the buyer (and listing), close this call, book a callback if one was given. */
export async function logResult(db: Db, r: CallAssignment, data: CallLog, actor: CurrentUser) {
  if (r.status !== "open") throw new HttpError(422, "This call is already closed");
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
  await patch(db, callAssignments, r, { status: "done", completed_at: utcnow(), interaction_id: it.id, updated_by_id: actor.id } as never);
  let next: CallAssignment | null = null;
  if (callback && data.callback_at) {
    next = await insert(db, callAssignments, {
      caller_id: r.caller_id ?? actor.id, person_id: r.person_id, property_id: r.property_id, kind: "callback", status: "open",
      due_at: data.callback_at, notes: data.summary ?? null, created_by_id: actor.id, updated_by_id: actor.id,
    } as never);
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
    summary: `Call logged: ${data.disposition}${next ? ", callback booked" : ""}`, ip_address: actor.ip_address,
  });
  await db.commit();
  return { interaction_id: it.id, callback_id: next?.id ?? null };
}
