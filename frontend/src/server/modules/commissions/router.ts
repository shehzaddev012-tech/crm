import { created } from "../../core/http";
import { Router } from "../../core/router";
import { commissionCreate } from "./schemas";
import * as service from "./service";

export const router = new Router();

router.post("/commissions", async (ctx) => {
  const user = await ctx.require("commissions", "create");
  const body = await ctx.body(commissionCreate);
  return created(service.toOut(await service.create(ctx.db, body, user)));
});
