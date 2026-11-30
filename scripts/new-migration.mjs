// Creates a reviewed SQL migration for the production PostgreSQL database: the difference between the database at
// DATABASE_URL (production or a staging copy) and prisma/schema.prisma. Nothing is applied; read the SQL, then run
// `npm run db:migrate:deploy` against that database.
//   DATABASE_URL=postgres://… npm run db:migration:new -- add_match_clock
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

const url = process.env.DATABASE_URL ?? "";
if (!/^postgres(ql)?:\/\//.test(url)) { console.error("Set DATABASE_URL to the PostgreSQL database to compare against."); process.exit(1); }
const name = (process.argv[2] ?? "change").replace(/[^a-z0-9_]/gi, "_").toLowerCase();
const root = resolve(import.meta.dirname, "..");
const pg = join(tmpdir(), `schema-pg-${Date.now()}.prisma`);
writeFileSync(pg, readFileSync(join(root, "prisma/schema.prisma"), "utf8").replace(/provider\s*=\s*"sqlite"/, 'provider = "postgresql"'));
const sql = execFileSync("npx", ["prisma", "migrate", "diff", "--from-url", url, "--to-schema-datamodel", pg, "--script"], { cwd: root, encoding: "utf8" });
if (!sql.trim() || /^-- This is an empty migration/m.test(sql)) { console.log("No changes: the database already matches the schema."); process.exit(0); }
const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
const dir = join(root, "prisma/migrations", `${stamp}_${name}`);
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "migration.sql"), sql);
console.log(`Wrote ${dir}/migration.sql: review it, then apply with npm run db:migrate:deploy.`);
if (/DROP (TABLE|COLUMN)/i.test(sql)) console.log("WARNING: this migration drops data (DROP TABLE/COLUMN). Check it carefully.");
