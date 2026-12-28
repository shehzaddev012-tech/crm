import { created, HttpError, noContent } from "../../core/http";
import { Router } from "../../core/router";
import * as propertyService from "../properties/service";
import * as interests from "./interests";
import { buyBoxCreate, buyBoxUpdate, interestCreate, interestUpdate, milestoneIn } from "./schemas";
import * as service from "./service";

export const router = new Router();

router.get("/buy-boxes", async (ctx) => {
  await ctx.require("buybox", "view");
  const q = ctx.query;
  return service.list(ctx.db, service.buildWhere({ person_id: q.uuid("person_id"), organization_id: q.uuid("organization_id"), active: q.bool("active") }));
});

router.post("/buy-boxes", async (ctx) => {
  const user = await ctx.require("buybox", "create");
  const b = await service.create(ctx.db, await ctx.body(buyBoxCreate), user);
  return created((await service.toOuts(ctx.db, [b]))[0]);
});

router.get("/buy-boxes/{box_id}", async (ctx) => {
  await ctx.require("buybox", "view");
  return (await service.toOuts(ctx.db, [await service.get(ctx.db, ctx.uuid("box_id"))]))[0];
});

router.patch("/buy-boxes/{box_id}", async (ctx) => {
  const user = await ctx.require("buybox", "edit");
  const body = await ctx.body(buyBoxUpdate);
  const b = await service.get(ctx.db, ctx.uuid("box_id"));
  const merged = { ...b, ...body };
  if (!merged.person_id && !merged.organization_id) throw new HttpError(422, "A buy box belongs to a buyer: choose a person or a company");
  return (await service.toOuts(ctx.db, [await service.update(ctx.db, b, body, user)]))[0];
});

router.delete("/buy-boxes/{box_id}", async (ctx) => {
  const user = await ctx.require("buybox", "delete");
  await service.archive(ctx.db, await service.get(ctx.db, ctx.uuid("box_id")), user);
  return noContent();
});

/** Properties that fit this buy box (matches, then ones that need more data). */
router.get("/buy-boxes/{box_id}/properties", async (ctx) => {
  await ctx.require("buybox", "view");
  await ctx.require("properties", "view");
  const b = await service.get(ctx.db, ctx.uuid("box_id"));
  return service.propertiesFor(ctx.db, b, { include_fail: ctx.query.bool("include_fail") ?? false });
});

/** Buyers whose active buy box this property fits. */
router.get("/properties/{property_id}/buyers", async (ctx) => {
  await ctx.require("buybox", "view");
  await ctx.require("properties", "view");
  const p = await propertyService.getProperty(ctx.db, ctx.uuid("property_id"));
  return service.buyersFor(ctx.db, p, { include_fail: ctx.query.bool("include_fail") ?? false });
});

// ---- buyer interest per property ----

router.get("/property-interests", async (ctx) => {
  await ctx.require("buybox", "view");
  const q = ctx.query;
  return interests.list(ctx.db, {
    property_id: q.uuid("property_id"), person_id: q.uuid("person_id"), organization_id: q.uuid("organization_id"), status: q.strs("status"),
  });
});

router.post("/property-interests", async (ctx) => {
  const user = await ctx.require("buybox", "edit");
  const r = await interests.upsert(ctx.db, await ctx.body(interestCreate), user);
  return created((await interests.toOuts(ctx.db, [r]))[0]);
});

router.patch("/property-interests/{interest_id}", async (ctx) => {
  const user = await ctx.require("buybox", "edit");
  const body = await ctx.body(interestUpdate);
  const r = await interests.update(ctx.db, await interests.get(ctx.db, ctx.uuid("interest_id")), body, user);
  return (await interests.toOuts(ctx.db, [r]))[0];
});

router.delete("/property-interests/{interest_id}", async (ctx) => {
  const user = await ctx.require("buybox", "edit");
  await interests.archive(ctx.db, await interests.get(ctx.db, ctx.uuid("interest_id")), user);
  return noContent();
});

router.post("/property-interests/{interest_id}/milestone", async (ctx) => {
  const user = await ctx.require("buybox", "edit");
  const body = await ctx.body(milestoneIn);
  const r = await interests.milestone(ctx.db, await interests.get(ctx.db, ctx.uuid("interest_id")), body, user);
  return (await interests.toOuts(ctx.db, [r]))[0];
});
