import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { db } from "./client";

let ready: Promise<void> | undefined;

async function install() {
  const present = await db.execute<{ ready: boolean }>(sql`
    select to_regclass('public.gradebook_period_checkpoints') is not null as ready
  `);
  if (present.rows[0]?.ready) return;
  const migration = await readFile(
    join(process.cwd(), "drizzle", "0005_gradebook_period_archive.sql"),
    "utf8",
  );
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(689186704, 5)`);
    // Use the same checked-in additive DDL as the explicit Drizzle migration.
    for (const statement of migration.split("--> statement-breakpoint"))
      if (statement.trim()) await tx.execute(sql.raw(statement));
  });
}

export function ensurePeriodSchema() {
  ready ??= install().catch((error: unknown) => {
    ready = undefined;
    throw error;
  });
  return ready;
}
