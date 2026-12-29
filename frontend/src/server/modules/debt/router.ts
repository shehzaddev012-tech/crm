import { asc, desc, eq, sql } from "drizzle-orm";
import { propertyScope } from "../../common/access";

import { applySort, facetCounts, page, paginate } from "../../common/query";
import { created, noContent } from "../../core/http";
import { Ctx, Router } from "../../core/router";
import {
  LOAN_STATUSES, LOAN_TYPES, loanEvents, loans, PREPAYMENT_TYPES, RATE_TYPES, RECOURSE_TYPES,
} from "./schema";
import { collateralIn, debtSettingsIn, loanCreate, loanUpdate } from "./schemas";
import * as requests from "./requests";
import { loanRequestCreate, loanRequestUpdate, requestLenderIn, requestLenderUpdate } from "./schemas";
import * as service from "./service";
import type { LoanFilters } from "./service";

export const router = new Router();

// ---------------------------------------------------------------- loan requests (one need, many lenders)

router.get("/loan-requests", async (ctx) => {
  await ctx.require("debt", "view");
  const p = ctx.listParams();
  const q = ctx.query;
  const f = { q: q.str("q", { max: 200 }), status: q.strs("status"), property_id: q.uuid("property_id"), opportunity_id: q.uuid("opportunity_id") };
  const { items, total } = await requests.list(ctx.db, f, p.page, p.page_size);
  return page(items, total, p);
});

router.post("/loan-requests", async (ctx) => {
  const user = await ctx.require("debt", "create");
  const body = await ctx.body(loanRequestCreate);
  return created(await requests.toOut(ctx.db, await requests.create(ctx.db, body, user)));
});

router.get("/loan-requests/{request_id}", async (ctx) => {
  await ctx.require("debt", "view");
  return requests.toOut(ctx.db, await requests.get(ctx.db, ctx.uuid("request_id")));
});

router.patch("/loan-requests/{request_id}", async (ctx) => {
  const user = await ctx.require("debt", "edit");
  const body = await ctx.body(loanRequestUpdate);
  const r = await requests.update(ctx.db, await requests.get(ctx.db, ctx.uuid("request_id")), body, user);
  return requests.toOut(ctx.db, r);
});

router.delete("/loan-requests/{request_id}", async (ctx) => {
  const user = await ctx.require("debt", "delete");
  await requests.archive(ctx.db, await requests.get(ctx.db, ctx.uuid("request_id")), user);
  return noContent();
});

router.post("/loan-requests/{request_id}/lenders", async (ctx) => {
  const user = await ctx.require("debt", "edit");
  const body = await ctx.body(requestLenderIn);
  const r = await requests.get(ctx.db, ctx.uuid("request_id"));
  await requests.addLender(ctx.db, r, body, user);
  return created(await requests.toOut(ctx.db, r));
});

router.patch("/loan-requests/{request_id}/lenders/{lender_id}", async (ctx) => {
  const user = await ctx.require("debt", "edit");
  const body = await ctx.body(requestLenderUpdate);
  const r = await requests.get(ctx.db, ctx.uuid("request_id"));
  await requests.updateLender(ctx.db, r, ctx.uuid("lender_id"), body, user);
  return requests.toOut(ctx.db, r);
});

router.delete("/loan-requests/{request_id}/lenders/{lender_id}", async (ctx) => {
  const user = await ctx.require("debt", "edit");
  const r = await requests.get(ctx.db, ctx.uuid("request_id"));
  await requests.removeLender(ctx.db, r, ctx.uuid("lender_id"), user);
  return requests.toOut(ctx.db, r);
});

router.post("/loan-requests/{request_id}/lenders/{lender_id}/accept", async (ctx) => {
  const user = await ctx.require("debt", "create");
  const r = await requests.get(ctx.db, ctx.uuid("request_id"));
  const loan = await requests.acceptQuote(ctx.db, r, ctx.uuid("lender_id"), user);
  return { request: await requests.toOut(ctx.db, r), loan_id: loan.id };
});

const t = loans;
const SORTS = {
  label: t.name, lender_name: t.lender_name, current_balance: t.current_balance, rate: t.rate,
  maturity_on: t.maturity_on, status: t.status, covenant_state: t.covenant_state, loan_type: t.loan_type,
  updated_at: t.updated_at,
};
const MATURITY_ASC = sql`${t.maturity_on} asc nulls last`;

function filters(ctx: Ctx): LoanFilters {
  const q = ctx.query;
  return {
    scope: propertyScope(ctx.user, loans.property_id),
    q: q.str("q", { max: 200 }),
    status: q.strs("status"),
    rate_type: q.strs("rate_type"),
    loan_type: q.strs("loan_type"),
    covenant_state: q.strs("covenant_state"),
    lender_name: q.strs("lender_name"),
    property_id: q.uuid("property_id"),
    asset_id: q.uuid("asset_id"),
    maturity_from: q.date("maturity_from"),
    maturity_to: q.date("maturity_to"),
  };
}

// ---- Out mappers (response_model equivalents) ----

const loanEventOut = (e: typeof loanEvents.$inferSelect) => ({
  id: e.id, event_type: e.event_type, at: e.at, effective_on: e.effective_on, field: e.field, from_value: e.from_value,
  to_value: e.to_value, note: e.note, actor_name: e.actor_name,
});

router.get("/loans", async (ctx) => {
  await ctx.require("debt", "view");
  const p = ctx.listParams();
  const f = filters(ctx);
  const order = applySort(p.sort, SORTS, MATURITY_ASC);
  const [items, total] = await paginate(ctx.db, loans, service.buildWhere(f), order, p);
  return page(await service.toItems(ctx.db, items), total, p);
});

router.get("/loans/facets", async (ctx) => {
  await ctx.require("debt", "view");
  const f = filters(ctx);
  const w = (key: string) => service.buildWhere(f, new Set([key]));
  return {
    status: await facetCounts(ctx.db, loans, w("status"), t.status),
    rate_type: await facetCounts(ctx.db, loans, w("rate_type"), t.rate_type),
    loan_type: await facetCounts(ctx.db, loans, w("loan_type"), t.loan_type),
    covenant_state: await facetCounts(ctx.db, loans, w("covenant_state"), t.covenant_state),
    lender_name: await facetCounts(ctx.db, loans, w("lender_name"), t.lender_name),
  };
});

router.get("/loans/meta", async (ctx) => {
  await ctx.require("debt", "view");
  return {
    statuses: LOAN_STATUSES, loan_types: LOAN_TYPES, rate_types: RATE_TYPES, recourse: RECOURSE_TYPES,
    prepayment_types: PREPAYMENT_TYPES,
  };
});

router.get("/loans/settings", async (ctx) => {
  await ctx.require("debt", "view");
  return service.getSettings(ctx.db);
});

router.put("/loans/settings", async (ctx) => {
  const user = await ctx.require("debt", "approve");
  return service.saveSettings(ctx.db, await ctx.body(debtSettingsIn), user);
});

router.post("/loans/scan", async (ctx) => {
  const user = await ctx.require("debt", "edit");
  const result = await service.scan(ctx.db, user);
  await ctx.db.commit();
  return result;
});

router.get("/loans/by-property/{property_id}", async (ctx) => {
  await ctx.require("debt", "view");
  const rows = await ctx.db
    .select()
    .from(loans)
    .where(service.buildWhere({ property_id: ctx.uuid("property_id") }))
    .orderBy(asc(loans.status), MATURITY_ASC);
  return service.toItems(ctx.db, rows);
});

// ---------------------------------------------------------------- by-id sub-resources (declared before /{loan_id})

// ---------------------------------------------------------------- loan record

router.post("/loans", async (ctx) => {
  const user = await ctx.require("debt", "create");
  const body = await ctx.body(loanCreate);
  return created(await service.toOut(ctx.db, await service.create(ctx.db, body, user)));
});

router.get("/loans/{loan_id}", async (ctx) => {
  await ctx.require("debt", "view");
  return service.toOut(ctx.db, await service.get(ctx.db, ctx.uuid("loan_id")));
});

router.patch("/loans/{loan_id}", async (ctx) => {
  const user = await ctx.require("debt", "edit");
  const loanId = ctx.uuid("loan_id");
  const body = await ctx.body(loanUpdate);
  return service.toOut(ctx.db, await service.update(ctx.db, await service.get(ctx.db, loanId), body, user));
});

router.delete("/loans/{loan_id}", async (ctx) => {
  const user = await ctx.require("debt", "delete");
  await service.archive(ctx.db, await service.get(ctx.db, ctx.uuid("loan_id")), user);
  return noContent();
});

router.get("/loans/{loan_id}/events", async (ctx) => {
  await ctx.require("debt", "view");
  const loanId = ctx.uuid("loan_id");
  await service.get(ctx.db, loanId);
  const rows = await ctx.db.select().from(loanEvents).where(eq(loanEvents.loan_id, loanId)).orderBy(desc(loanEvents.at));
  return rows.map(loanEventOut);
});

router.post("/loans/{loan_id}/collateral", async (ctx) => {
  const user = await ctx.require("debt", "edit");
  const loanId = ctx.uuid("loan_id");
  const body = await ctx.body(collateralIn);
  const loan = await service.get(ctx.db, loanId);
  await service.addCollateral(ctx.db, loan, body, user);
  return created(await service.toOut(ctx.db, loan));
});

router.delete("/loans/{loan_id}/collateral/{link_id}", async (ctx) => {
  const user = await ctx.require("debt", "edit");
  const loanId = ctx.uuid("loan_id");
  const linkId = ctx.uuid("link_id");
  await service.removeCollateral(ctx.db, await service.get(ctx.db, loanId), linkId, user);
  return noContent();
});

