/**
 * Creates the Home module tables. On an empty non-production database it also adds development users and sample deals.
 * Run with: npm run db:setup  (reads DATABASE_URL, SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD from .env)
 */
import bcrypt from "bcryptjs";
import { existsSync, readFileSync } from "node:fs";
import postgres from "postgres";

function loadEnv(file: string) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
  }
}
loadEnv(".env");

// Creating tables needs more rights than the running app should have: use MIGRATION_DATABASE_URL (an owner role) when set.
const url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const sql = postgres(url, { max: 1, onnotice: () => undefined });

const day = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

async function main() {
  await sql`create schema if not exists equitify`;
  await sql`create table if not exists equitify.users (
    id uuid primary key default gen_random_uuid(),
    email text not null unique,
    name text not null,
    role text not null default 'member',
    password_hash text not null,
    created_at timestamptz not null default now())`;
  await sql`create table if not exists equitify.properties (
    id uuid primary key default gen_random_uuid(),
    name text not null, city text, asset_type text,
    created_at timestamptz not null default now())`;
  await sql`create table if not exists equitify.deals (
    id uuid primary key default gen_random_uuid(),
    property_id uuid not null references equitify.properties(id),
    stage text not null default 'Sourced',
    owner_id uuid references equitify.users(id),
    waiting_on text,
    created_at timestamptz not null default now())`;
  await sql`create table if not exists equitify.tasks (
    id uuid primary key default gen_random_uuid(),
    deal_id uuid not null references equitify.deals(id),
    title text not null,
    kind text not null default 'followup',
    due_on date,
    owner_id uuid references equitify.users(id),
    status text not null default 'open',
    created_at timestamptz not null default now())`;
  await sql`create table if not exists equitify.login_attempts (
    key text primary key,
    failures integer not null default 0,
    window_start timestamptz not null default now())`;
  await sql`create table if not exists equitify.deal_members (
    deal_id uuid not null references equitify.deals(id) on delete cascade,
    user_id uuid not null references equitify.users(id) on delete cascade,
    created_at timestamptz not null default now(),
    primary key (deal_id, user_id))`;
  await sql`create table if not exists equitify.login_known (
    email text not null, ip text not null,
    last_success timestamptz not null default now(),
    primary key (email, ip))`;
  await sql`create index if not exists tasks_open_due on equitify.tasks (status, due_on)`;

  const production = [process.env.NODE_ENV, process.env.ENVIRONMENT, process.env.VERCEL_ENV].some((v) => v?.toLowerCase() === "production");
  const [{ count }] = await sql<{ count: number }[]>`select count(*)::int as count from equitify.users`;
  if (count > 0) return console.log("Tables are ready. Users already exist, nothing was seeded.");

  const email = process.env.SEED_ADMIN_EMAIL;
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!email || !password) throw new Error("Set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD to create the first user");

  if (production) {
    // Production never gets sample data or the shared-password teammate; only the first admin, with a strong password.
    if (password.length < 12) throw new Error("In production SEED_ADMIN_PASSWORD must be at least 12 characters");
    await sql`insert into equitify.users (email, name, role, password_hash) values (${email.toLowerCase()}, 'Administrator', 'admin', ${bcrypt.hashSync(password, 12)})`;
    return console.log(`Tables are ready. Created the first admin ${email}. No sample data is created in production.`);
  }

  const hash = (p: string) => bcrypt.hashSync(p, 10);
  const [admin] = await sql`insert into equitify.users (email, name, role, password_hash) values (${email.toLowerCase()}, 'Hisham Ahmad', 'admin', ${hash(password)}) returning id`;
  const [teammate] = await sql`insert into equitify.users (email, name, role, password_hash) values ('analyst@equitify.local', 'Sara Malik', 'member', ${hash(password)}) returning id`;

  const samples = [
    { name: "500 West University", city: "Denton, TX", asset: "Single tenant retail", stage: "Negotiation", owner: admin.id, waiting: "Seller",
      tasks: [["Respond to seller's counteroffer", "decision", -2, admin.id], ["Confirm title commitment received", "followup", 4, admin.id]] },
    { name: "Riverside Plaza", city: "Austin, TX", asset: "Shopping center", stage: "Due diligence", owner: teammate.id, waiting: "Title company",
      tasks: [["Collect six-month rent roll", "file", 0, teammate.id], ["Order property insurance quote", "followup", 9, teammate.id]] },
    { name: "Elm Street Industrial", city: "Dallas, TX", asset: "Industrial", stage: "Underwriting", owner: admin.id, waiting: null,
      tasks: [["Call owner about asking price", "call", 1, admin.id], ["Request lender term sheet", "financing", 14, admin.id]] },
    { name: "Maple Ridge Apartments", city: "Plano, TX", asset: "Multifamily", stage: "Contact", owner: teammate.id, waiting: "Seller",
      tasks: [["Follow up on missing estoppel", "followup", -5, teammate.id]] },
  ] as const;

  for (const s of samples) {
    const [p] = await sql`insert into equitify.properties (name, city, asset_type) values (${s.name}, ${s.city}, ${s.asset}) returning id`;
    const [d] = await sql`insert into equitify.deals (property_id, stage, owner_id, waiting_on) values (${p.id}, ${s.stage}, ${s.owner}, ${s.waiting}) returning id`;
    // One deal is shared with the teammate, to show how a member gets access to someone else's deal.
    if (s.name === "Elm Street Industrial") await sql`insert into equitify.deal_members (deal_id, user_id) values (${d.id}, ${teammate.id})`;
    for (const [title, kind, offset, owner] of s.tasks) {
      await sql`insert into equitify.tasks (deal_id, title, kind, due_on, owner_id) values (${d.id}, ${title}, ${kind}, ${day(offset)}, ${owner})`;
    }
  }
  console.log(`Tables are ready. Created development users ${email} and analyst@equitify.local, plus ${samples.length} sample deals.`);
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => sql.end());
