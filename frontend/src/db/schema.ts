import { date, integer, pgSchema, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";

/** Everything lives in its own Postgres schema so it never collides with other tables in the database. */
export const crm = pgSchema("equitify");

export const users = crm.table("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  role: text("role").notNull().default("member"),
  password_hash: text("password_hash").notNull(),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const properties = crm.table("properties", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  city: text("city"),
  asset_type: text("asset_type"),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const deals = crm.table("deals", {
  id: uuid("id").primaryKey().defaultRandom(),
  property_id: uuid("property_id").notNull().references(() => properties.id),
  stage: text("stage").notNull().default("Sourced"),
  owner_id: uuid("owner_id").references(() => users.id),
  waiting_on: text("waiting_on"),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const tasks = crm.table("tasks", {
  id: uuid("id").primaryKey().defaultRandom(),
  deal_id: uuid("deal_id").notNull().references(() => deals.id),
  title: text("title").notNull(),
  kind: text("kind").notNull().default("followup"),
  due_on: date("due_on", { mode: "string" }),
  owner_id: uuid("owner_id").references(() => users.id),
  status: text("status").notNull().default("open"),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Failed sign-in counters used to rate-limit the login endpoint. */
export const loginAttempts = crm.table("login_attempts", {
  key: text("key").primaryKey(),
  failures: integer("failures").notNull().default(0),
  window_start: timestamp("window_start", { withTimezone: true }).notNull().defaultNow(),
});

/** Extra people a deal has been shared with (members see the whole deal; limited users are never added through this). */
export const dealMembers = crm.table(
  "deal_members",
  {
    deal_id: uuid("deal_id").notNull().references(() => deals.id, { onDelete: "cascade" }),
    user_id: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.deal_id, t.user_id] })],
);

/** Places an account has signed in from, so a sustained guessing attack cannot lock the owner out of their usual network. */
export const loginKnown = crm.table(
  "login_known",
  {
    email: text("email").notNull(),
    ip: text("ip").notNull(),
    last_success: timestamp("last_success", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.email, t.ip] })],
);
