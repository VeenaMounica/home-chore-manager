/**
 * Admin CLI for the D1 database (local by default, --remote for production).
 *
 *   npm run seed  -w apps/api -- --owner you@example.com:You --member partner@example.com:Partner
 *                 [--name "Home"] [--tz Europe/Berlin] [--remote]
 *   npm run token -w apps/api -- --email you@example.com [--label "Pixel 8"] [--remote]
 *
 * Tokens are printed once and only their hash is stored. Paste a token into the
 * app's Connect screen.
 */
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { isValidTimeZone, todayIn } from "@homechore/core";
import { generateToken, hashToken } from "../src/lib/tokens";
import { SEED_CHORES } from "./seed-data";

const API_DIR = path.resolve(import.meta.dirname, "..");
const DB_NAME = "homechore";

const sql = (value: string | number | null) =>
  value === null ? "NULL" : typeof value === "number" ? String(value) : `'${value.replace(/'/g, "''")}'`;

// Run Wrangler's JS entry point directly with Node: no shell, so nothing in the SQL or
// emails can be mangled by Windows quoting.
const WRANGLER_BIN = path.join(path.dirname(createRequire(import.meta.url).resolve("wrangler/package.json")), "bin", "wrangler.js");

function wrangler(args: string[]): string {
  const res = spawnSync(process.execPath, [WRANGLER_BIN, ...args], {
    cwd: API_DIR,
    encoding: "utf8",
    env: { ...process.env, WRANGLER_HIDE_BANNER: "true", CI: "true" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (res.status !== 0) throw new Error(`wrangler ${args.slice(0, 3).join(" ")} failed:\n${res.stderr || res.stdout}`);
  return res.stdout;
}

/**
 * `--json` output, minus any progress lines Wrangler prints first (remote
 * execution adds lines like "├ Checking if file needs uploading").
 */
function parseJsonOutput(stdout: string): { results?: Record<string, unknown>[] }[] {
  const start = stdout.search(/^\s*\[/m);
  if (start === -1) throw new Error(`Unexpected wrangler output:\n${stdout}`);
  return JSON.parse(stdout.slice(start));
}

const target = (remote: boolean) => (remote ? "--remote" : "--local");

/** A single read query. Uses --command, because remote --file runs as a bulk import that returns no rows. */
function d1Query(sql: string, remote: boolean): Record<string, unknown>[] {
  const out = wrangler(["d1", "execute", DB_NAME, target(remote), "--command", sql, "--json"]);
  return parseJsonOutput(out).at(-1)?.results ?? [];
}

/** Runs a batch of write statements from a temporary SQL file. */
function d1Exec(statements: string, remote: boolean): void {
  const dir = mkdtempSync(path.join(tmpdir(), "homechore-"));
  const file = path.join(dir, "statements.sql");
  writeFileSync(file, statements);
  try {
    wrangler(["d1", "execute", DB_NAME, target(remote), "--file", file, "--json", "--yes"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function parsePerson(spec: string): { email: string; name: string | null } {
  const [email, ...rest] = spec.split(":");
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error(`Invalid email: ${spec}`);
  return { email: email.trim(), name: rest.join(":").trim() || null };
}

async function seed(argv: string[]) {
  const { values } = parseArgs({
    args: argv,
    options: {
      owner: { type: "string" },
      member: { type: "string", multiple: true },
      name: { type: "string", default: "Home" },
      tz: { type: "string", default: "Europe/Berlin" },
      remote: { type: "boolean", default: false },
    },
  });
  if (!values.owner) throw new Error("--owner email[:Name] is required");
  if (!isValidTimeZone(values.tz)) throw new Error(`Unknown timezone: ${values.tz}`);

  const existing = d1Query("SELECT COUNT(*) AS n FROM households", values.remote);
  if (Number(existing[0]?.n ?? 0) > 0) {
    throw new Error("A household already exists; refusing to seed twice. Use `npm run token` to add devices.");
  }

  const people = [
    { ...parsePerson(values.owner), role: "owner" as const },
    ...(values.member ?? []).map((m) => ({ ...parsePerson(m), role: "member" as const })),
  ];
  const householdId = crypto.randomUUID();
  const today = todayIn(values.tz);
  const lines: string[] = [
    `INSERT INTO households (id, name, timezone, weekly_digest_dow) VALUES (${sql(householdId)}, ${sql(values.name)}, ${sql(values.tz)}, 0);`,
  ];
  const tokens: { email: string; token: string }[] = [];

  for (const p of people) {
    const userId = crypto.randomUUID();
    const token = generateToken();
    tokens.push({ email: p.email, token });
    lines.push(
      `INSERT INTO users (id, email, display_name) VALUES (${sql(userId)}, ${sql(p.email)}, ${sql(p.name)});`,
      `INSERT INTO household_members (household_id, user_id, role) VALUES (${sql(householdId)}, ${sql(userId)}, ${sql(p.role)});`,
      `INSERT INTO api_tokens (token_hash, user_id, label) VALUES (${sql(await hashToken(token))}, ${sql(userId)}, 'seed');`,
    );
  }
  for (const c of SEED_CHORES) {
    lines.push(
      `INSERT INTO chores (id, household_id, title, category, interval_unit, interval_count, next_due_date)
       VALUES (${sql(crypto.randomUUID())}, ${sql(householdId)}, ${sql(c.title)}, ${sql(c.category)}, ${sql(c.interval.unit)}, ${c.interval.count}, ${sql(today)});`,
    );
  }
  d1Exec(lines.join("\n"), values.remote);

  console.log(`\nSeeded household "${values.name}" (${values.tz}) with ${SEED_CHORES.length} chores, all due ${today}.`);
  printTokens(tokens);
}

async function token(argv: string[]) {
  const { values } = parseArgs({
    args: argv,
    options: {
      email: { type: "string" },
      label: { type: "string" },
      remote: { type: "boolean", default: false },
    },
  });
  if (!values.email) throw new Error("--email is required");
  const { email } = parsePerson(values.email);
  const users = d1Query(`SELECT id FROM users WHERE email = ${sql(email)}`, values.remote);
  const userId = users[0]?.id;
  if (typeof userId !== "string") throw new Error(`No user with email ${email}`);

  const plain = generateToken();
  d1Exec(
    `INSERT INTO api_tokens (token_hash, user_id, label) VALUES (${sql(await hashToken(plain))}, ${sql(userId)}, ${sql(values.label ?? null)});`,
    values.remote,
  );
  printTokens([{ email, token: plain }]);
}

function printTokens(tokens: { email: string; token: string }[]) {
  console.log("\nAPI tokens (shown once; store them somewhere safe):");
  for (const t of tokens) console.log(`  ${t.email.padEnd(32)} ${t.token}`);
  console.log("");
}

const [command, ...rest] = process.argv.slice(2);
const commands: Record<string, (argv: string[]) => Promise<void>> = { seed, token };
const run = command ? commands[command] : undefined;
if (!run) {
  console.error("Usage: admin.ts <seed|token> [options]");
  process.exit(1);
}
run(rest).catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
