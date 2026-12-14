/**
 * Creates (or updates) the PostgreSQL role the running app should use, instead of a superuser.
 * Run once per environment, as a role that may create roles (an admin), AFTER `npm run db:setup`:
 *   APP_DB_PASSWORD=<strong password> npm run db:app-role
 * Then point the app's DATABASE_URL at the new role; keep the owner/admin URL only in MIGRATION_DATABASE_URL.
 * The role can read and write the equitify.* tables and nothing else: no superuser, no CREATE anywhere, no access to
 * the public schema or any other schema.
 */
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

const url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
const role = process.env.APP_DB_ROLE ?? "equitify_app";
const password = process.env.APP_DB_PASSWORD;
if (!url) throw new Error("DATABASE_URL (or MIGRATION_DATABASE_URL) is not set");
if (!password || password.length < 16) throw new Error("Set APP_DB_PASSWORD to a random value of at least 16 characters");
if (!/^[a-z_][a-z0-9_]*$/.test(role)) throw new Error("APP_DB_ROLE may only contain lower-case letters, digits and underscores");

const sql = postgres(url, { max: 1, onnotice: () => undefined });

async function main() {
  const [db] = await sql<{ name: string }[]>`select current_database() as name`;
  const exists = (await sql`select 1 from pg_roles where rolname = ${role}`).length > 0;
  // Role statements cannot take bind parameters, so the password is passed as an escaped literal.
  const literal = "'" + password!.replace(/'/g, "''") + "'";
  const attrs = "LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS";
  await sql.unsafe(`${exists ? "ALTER" : "CREATE"} ROLE "${role}" ${attrs} PASSWORD ${literal}`);

  await sql.unsafe(`REVOKE ALL ON DATABASE "${db.name}" FROM "${role}"`);
  await sql.unsafe(`GRANT CONNECT ON DATABASE "${db.name}" TO "${role}"`);
  await sql.unsafe(`GRANT USAGE ON SCHEMA equitify TO "${role}"`);
  await sql.unsafe(`REVOKE ALL ON ALL TABLES IN SCHEMA equitify FROM "${role}"`);
  await sql.unsafe(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA equitify TO "${role}"`);
  // Tables added by later modules are covered automatically when they are created by the role that runs the migrations.
  await sql.unsafe(`ALTER DEFAULT PRIVILEGES IN SCHEMA equitify GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO "${role}"`);
  // Never reach into other schemas, including public.
  await sql.unsafe(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM "${role}"`);
  await sql.unsafe(`REVOKE ALL ON SCHEMA public FROM "${role}"`);
  console.log(`Role "${role}" is ready: read/write on equitify.* only, no superuser, cannot create objects.`);
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => sql.end());
