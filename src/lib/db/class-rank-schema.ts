import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { db } from "./client";

let ready: Promise<void> | undefined;

async function install() {
  const present = await db.execute<{ ready: boolean }>(sql`
    select count(*) = 2 as ready
    from pg_attribute
    where attrelid = 'public.gradebook_heads'::regclass
      and attname in ('class_rank_consent_key', 'class_rank_scores')
      and not attisdropped
  `);
  if (present.rows[0]?.ready) return;
  const migration = await readFile(
    join(process.cwd(), "drizzle", "0006_class_rank_consent.sql"),
    "utf8",
  );
  await db.transaction(async (tx) => {
    await tx.execute(sql`set local lock_timeout = '2s'`);
    await tx.execute(sql`select pg_advisory_xact_lock(689186704, 6)`);
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim()) await tx.execute(sql.raw(statement));
    }
  });
}

export function ensureClassRankSchema() {
  ready ??= install().catch((error: unknown) => {
    ready = undefined;
    throw error;
  });
  return ready;
}
