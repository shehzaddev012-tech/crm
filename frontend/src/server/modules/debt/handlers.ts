import { and, eq, isNull } from "drizzle-orm";

import * as events from "../../core/events";
import { loans } from "./schema";

events.on("user.deactivated", async (db, { user_id, reassign_to_id }) => {
  if (!reassign_to_id) return;
  await db
    .update(loans)
    .set({ owner_id: reassign_to_id })
    .where(and(eq(loans.owner_id, user_id), isNull(loans.deleted_at)));
});
