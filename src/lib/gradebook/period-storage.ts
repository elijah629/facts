import { and, asc, desc, eq, gt, isNull, lte } from "drizzle-orm";
import {
  gradebookHeads,
  gradebookPeriodCheckpoints,
  gradebookPeriodRevisions,
  gradebookPeriods,
} from "@/lib/db/schema";
import { applyGradebookDelta } from "./apply-delta";
import { diffGradebooks } from "./diff";
import { hashGradebook } from "./hash";
import { packGradebook, unpackGradebook } from "./packed";
import { type GradePeriod, periodMarks } from "./periods";
import {
  type HistoryTransaction,
  type RevisionRow,
  readHistoryHead,
  visitHistoryRange,
} from "./reconstruct";
import type { GradebookDelta, GradebookState } from "./types";

export type PeriodObservation = Pick<
  RevisionRow,
  "id" | "sequence" | "observedAt" | "stateHash"
>;
type PeriodRow = typeof gradebookPeriods.$inferSelect;
type RevisionInsert = typeof gradebookPeriodRevisions.$inferInsert;

function identify(state: GradebookState) {
  return {
    yearStart: state.yearRange.min,
    yearEnd: state.yearRange.max,
    term: state.term,
  };
}
function key(state: GradebookState) {
  return JSON.stringify([state.yearRange.min, state.yearRange.max, state.term]);
}
function forPeriod(streamId: string, state: GradebookState) {
  return and(
    eq(gradebookPeriods.streamId, streamId),
    eq(gradebookPeriods.yearStart, state.yearRange.min),
    eq(gradebookPeriods.yearEnd, state.yearRange.max),
    eq(gradebookPeriods.term, state.term),
  );
}
function latest(row: PeriodObservation, state: GradebookState) {
  return {
    latestRevisionId: row.id,
    latestSequence: row.sequence,
    latestStateHash: row.stateHash,
    latestObservedAt: row.observedAt,
    latestState: state,
  };
}
function revision(
  periodId: string,
  row: PeriodObservation,
  state: GradebookState,
  previous?: GradebookState,
) {
  return {
    revisionId: row.id,
    periodId,
    sequence: row.sequence,
    observedAt: row.observedAt,
    stateHash: row.stateHash,
    reverseDelta: previous
      ? packGradebook(diffGradebooks(state, previous))
      : null,
  };
}
function closing(row: PeriodObservation, state: GradebookState, at: Date) {
  return {
    closingRevisionId: row.id,
    closingSequence: row.sequence,
    closedAt: at,
    closingState: state,
  };
}
async function checkpoint(
  tx: HistoryTransaction,
  streamId: string,
  throughSequence: number,
) {
  await tx
    .insert(gradebookPeriodCheckpoints)
    .values({ streamId, throughSequence })
    .onConflictDoUpdate({
      target: gradebookPeriodCheckpoints.streamId,
      set: { throughSequence },
    });
}

// The caller holds the global gradebook head row lock throughout.
export async function storePeriodObservation(
  tx: HistoryTransaction,
  streamId: string,
  row: PeriodObservation,
  state: GradebookState,
  previousGlobal: GradebookState | null,
) {
  if (previousGlobal && key(state) !== key(previousGlobal)) {
    const [period] = await tx
      .select()
      .from(gradebookPeriods)
      .where(forPeriod(streamId, previousGlobal));
    if (!period) throw new Error("PERIOD_ARCHIVE_INCOMPLETE");
    await tx
      .update(gradebookPeriods)
      .set(
        closing(
          {
            id: period.latestRevisionId,
            sequence: period.latestSequence,
            stateHash: period.latestStateHash,
            observedAt: period.latestObservedAt,
          },
          period.latestState,
          row.observedAt,
        ),
      )
      .where(
        and(
          eq(gradebookPeriods.id, period.id),
          isNull(gradebookPeriods.closedAt),
        ),
      );
  }
  const [old] = await tx
    .select()
    .from(gradebookPeriods)
    .where(forPeriod(streamId, state));
  if (old && old.latestSequence >= row.sequence)
    throw new Error("PERIOD_ARCHIVE_OUT_OF_ORDER");
  const [period] = old
    ? [old]
    : await tx
        .insert(gradebookPeriods)
        .values({ streamId, ...identify(state), ...latest(row, state) })
        .returning();
  await tx
    .insert(gradebookPeriodRevisions)
    .values(revision(period.id, row, state, old?.latestState));
  if (old)
    await tx
      .update(gradebookPeriods)
      .set(latest(row, state))
      .where(eq(gradebookPeriods.id, old.id));
  await checkpoint(tx, streamId, row.sequence);
}

// Legacy reverse history is read once, newest first. Keep only one state per
// reporting period and flush compressed rows in batches.
async function backfillReverse(
  tx: HistoryTransaction,
  head: NonNullable<Awaited<ReturnType<typeof readHistoryHead>>>,
) {
  type Pending = { id: string; row: RevisionRow; state: GradebookState };
  const pending = new Map<string, Pending>();
  const closeouts = new Map<string, ReturnType<typeof closing>>();
  let newer: { key: string; date: Date } | undefined;
  let batch: RevisionInsert[] = [];
  async function flush() {
    if (!batch.length) return;
    await tx.insert(gradebookPeriodRevisions).values(batch);
    batch = [];
  }
  await visitHistoryRange(
    tx,
    head.streamId,
    async (row, state) => {
      const periodKey = key(state);
      const old = pending.get(periodKey);
      let id: string;
      if (old) {
        id = old.id;
        batch.push(revision(id, old.row, old.state, state));
      } else {
        const [period] = await tx
          .insert(gradebookPeriods)
          .values({
            streamId: head.streamId,
            ...identify(state),
            ...latest(row, state),
          })
          .returning({ id: gradebookPeriods.id });
        id = period.id;
      }
      pending.set(periodKey, { id, row, state });
      if (newer && newer.key !== periodKey)
        closeouts.set(id, closing(row, state, newer.date));
      newer = { key: periodKey, date: row.observedAt };
      if (batch.length >= 64) await flush();
    },
    0,
    undefined,
    head,
  );
  for (const { id, row, state } of pending.values())
    batch.push(revision(id, row, state));
  await flush();
  for (const [id, values] of closeouts) {
    await tx
      .update(gradebookPeriods)
      .set(values)
      .where(eq(gradebookPeriods.id, id));
  }
  await checkpoint(tx, head.streamId, head.headSequence);
}

// Idempotent under the same per-stream lock as live synchronization.
// A lagging checkpoint is possible only during a rollback or mixed deploy.
export async function catchUpPeriods(tx: HistoryTransaction, streamId: string) {
  const [lock] = await tx
    .select({ sequence: gradebookHeads.headSequence })
    .from(gradebookHeads)
    .where(eq(gradebookHeads.streamId, streamId))
    .for("update");
  if (!lock || lock.sequence < 0) return;
  const [saved] = await tx
    .select()
    .from(gradebookPeriodCheckpoints)
    .where(eq(gradebookPeriodCheckpoints.streamId, streamId));
  if (saved?.throughSequence === lock.sequence) return;
  if (saved && saved.throughSequence > lock.sequence)
    throw new Error("PERIOD_CHECKPOINT_AHEAD");
  const head = await readHistoryHead(tx, { streamId });
  if (!head) return;
  if (!saved && head.storageFormat === "reverse-v1") {
    await backfillReverse(tx, head);
    return;
  }
  let previous: GradebookState | null = null;
  if (head.storageFormat === "forward-v1") {
    const first = saved?.throughSequence ?? 0;
    await visitHistoryRange(
      tx,
      streamId,
      async (row, state) => {
        if (!saved || row.sequence > saved.throughSequence)
          await storePeriodObservation(tx, streamId, row, state, previous);
        previous = state;
      },
      first,
      undefined,
      head,
    );
    return;
  }
  // Reverse streams normally use the batched path above. Only a short suffix
  // written by an earlier deployment needs replay in chronological order.
  const gap: { row: RevisionRow; state: GradebookState }[] = [];
  await visitHistoryRange(
    tx,
    streamId,
    (row, state) => {
      gap.push({ row, state });
    },
    saved.throughSequence,
    undefined,
    head,
  );
  for (const { row, state } of gap.reverse()) {
    if (row.sequence > saved.throughSequence)
      await storePeriodObservation(tx, streamId, row, state, previous);
    previous = state;
  }
}

export async function listStoredPeriods(
  tx: HistoryTransaction,
  streamId: string,
): Promise<GradePeriod[]> {
  const rows = await tx
    .select()
    .from(gradebookPeriods)
    .where(eq(gradebookPeriods.streamId, streamId))
    .orderBy(
      desc(gradebookPeriods.yearStart),
      desc(gradebookPeriods.latestSequence),
    );
  return rows.map((row) => ({
    periodId: row.id,
    revisionId: row.latestRevisionId,
    sequence: row.latestSequence,
    observedAt: row.latestObservedAt.toISOString(),
    term: row.term,
    year: row.yearStart,
    endYear: row.yearEnd,
    classes: periodMarks(row.latestState),
    closeout:
      row.closedAt && row.closingRevisionId && row.closingState
        ? {
            revisionId: row.closingRevisionId,
            closedAt: row.closedAt.toISOString(),
            classes: periodMarks(row.closingState),
          }
        : null,
  }));
}

// Independent reconstruction reads only this period's compressed chain.
export async function readStoredPeriodRevision(
  tx: HistoryTransaction,
  streamId: string,
  periodId: string,
  revisionId: string,
): Promise<GradebookState | null> {
  const [period]: PeriodRow[] = await tx
    .select()
    .from(gradebookPeriods)
    .where(
      and(
        eq(gradebookPeriods.id, periodId),
        eq(gradebookPeriods.streamId, streamId),
      ),
    );
  if (!period) return null;
  let state = period.latestState;
  let cursor = period.latestSequence;
  let first = true;
  while (cursor >= 0) {
    const rows = await tx
      .select()
      .from(gradebookPeriodRevisions)
      .where(
        and(
          eq(gradebookPeriodRevisions.periodId, periodId),
          lte(gradebookPeriodRevisions.sequence, cursor),
        ),
      )
      .orderBy(desc(gradebookPeriodRevisions.sequence))
      .limit(64);
    if (!rows.length) break;
    for (const row of rows) {
      if (
        first &&
        (row.revisionId !== period.latestRevisionId ||
          row.stateHash !== period.latestStateHash)
      )
        throw new Error("PERIOD_ARCHIVE_HEAD_MISMATCH");
      first = false;
      if (hashGradebook(state) !== row.stateHash)
        throw new Error("PERIOD_ARCHIVE_INTEGRITY_CHECK_FAILED");
      if (row.revisionId === revisionId) return state;
      if (!row.reverseDelta) return null;
      state = applyGradebookDelta(
        state,
        unpackGradebook<GradebookDelta>(row.reverseDelta),
      );
      cursor = row.sequence - 1;
    }
  }
  return null;
}

export async function listStoredPeriodRevisions(
  tx: HistoryTransaction,
  streamId: string,
  periodId: string,
  after: number,
) {
  return tx
    .select({
      revisionId: gradebookPeriodRevisions.revisionId,
      sequence: gradebookPeriodRevisions.sequence,
      observedAt: gradebookPeriodRevisions.observedAt,
    })
    .from(gradebookPeriodRevisions)
    .innerJoin(
      gradebookPeriods,
      eq(gradebookPeriods.id, gradebookPeriodRevisions.periodId),
    )
    .where(
      and(
        eq(gradebookPeriods.streamId, streamId),
        eq(gradebookPeriods.id, periodId),
        gt(gradebookPeriodRevisions.sequence, after),
      ),
    )
    .orderBy(asc(gradebookPeriodRevisions.sequence))
    .limit(51);
}
