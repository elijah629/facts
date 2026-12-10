import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "../db/schema";
import { canonicalizeReport, reportFromCanonical } from "./canonicalize";
import { diffGradebooks } from "./diff";
import { hashGradebook } from "./hash";
import { convertHistory, type RevisionRow } from "./history-chain";
import { state } from "./history-fixture";
import type { HistoryTransaction } from "./reconstruct";

// The app pool is never queried: all reads below use the isolated Postgres engine.
process.env.DATABASE_URL ??= "postgresql://test:test@example.neon.tech/test";
const { readHistoryRange } = await import("./reconstruct");
const { historyPageInTransaction, timelineGrades } = await import(
  "./history-view"
);
const engine = new PGlite();
const database = drizzle(engine, { schema });
const streamId = crypto.randomUUID();
const foreignStream = crypto.randomUUID();
const foreignRevision = crypto.randomUUID();
const states = Array.from({ length: 30 }, (_, index) => {
  const current = state();
  current.classes.chemistry.assignments.a1.earned = String(20 + index);
  return current;
});
const rows: RevisionRow[] = states.map((current, index) => ({
  id: crypto.randomUUID(),
  sequence: index,
  kind: index ? "delta" : "initial",
  data: index ? diffGradebooks(states[index - 1], current) : current,
  observedAt: new Date(1788480000000 + index * 1000),
  stateHash: hashGradebook(current),
}));
const head = {
  currentState: states[states.length - 1],
  headSequence: 29,
  headStateHash: rows[rows.length - 1].stateHash,
  headRevisionId: rows[rows.length - 1].id,
};

beforeAll(async () => {
  await engine.exec(
    await Bun.file(
      `${import.meta.dir}/../../../drizzle/0000_amusing_bucky.sql`,
    ).text(),
  );
  await engine.exec(
    await Bun.file(
      `${import.meta.dir}/../../../drizzle/0001_reverse_history.sql`,
    ).text(),
  );
  await engine.exec(
    await Bun.file(
      `${import.meta.dir}/../../../drizzle/0002_daily_gradebook_history.sql`,
    ).text(),
  );
  await engine.exec(
    await Bun.file(
      `${import.meta.dir}/../../../drizzle/0004_school_standing.sql`,
    ).text(),
  );
  await engine.exec(
    await Bun.file(
      `${import.meta.dir}/../../../drizzle/0006_class_rank_consent.sql`,
    ).text(),
  );
  await database.insert(schema.user).values([
    { id: "owner", name: "Test owner", email: "owner@example.test" },
    { id: "other", name: "Test other", email: "other@example.test" },
  ]);
  await database.insert(schema.gradebookStreams).values([
    { id: streamId, userId: "owner" },
    { id: foreignStream, userId: "other" },
  ]);
  await database
    .insert(schema.gradebookRevisions)
    .values(rows.map((row) => ({ ...row, streamId })));
  await database.insert(schema.gradebookHeads).values({ ...head, streamId });
  await database
    .insert(schema.gradebookRevisions)
    .values({ ...rows[0], id: foreignRevision, streamId: foreignStream });
  await database.insert(schema.gradebookHeads).values({
    streamId: foreignStream,
    currentState: states[0],
    headSequence: 0,
    headStateHash: rows[0].stateHash,
    headRevisionId: foreignRevision,
  });
});
afterAll(async () => {
  await engine.close();
});
function transaction<T>(fn: (tx: HistoryTransaction) => Promise<T>) {
  return database.transaction((tx) => fn(tx as unknown as HistoryTransaction));
}
async function changeFormat(target: "forward-v1" | "reverse-v1", fail = false) {
  return transaction(async (tx) => {
    const [stream] = await tx
      .select()
      .from(schema.gradebookStreams)
      .where(eq(schema.gradebookStreams.id, streamId));
    const saved = await tx
      .select()
      .from(schema.gradebookRevisions)
      .where(eq(schema.gradebookRevisions.streamId, streamId));
    const converted = convertHistory(saved, stream.storageFormat, head, target);
    for (const row of converted)
      await tx
        .update(schema.gradebookRevisions)
        .set({ data: row.data })
        .where(eq(schema.gradebookRevisions.id, row.id));
    await tx
      .update(schema.gradebookStreams)
      .set({ storageFormat: target })
      .where(eq(schema.gradebookStreams.id, streamId));
    if (fail) throw new Error("SIMULATED_MIGRATION_FAILURE");
  });
}

describe("history storage and authenticated timeline queries", () => {
  test("real schema migrations preserve legacy storage and bounded pages", async () => {
    const page = await transaction((tx) =>
      historyPageInTransaction(tx, "owner"),
    );
    expect(page.points).toHaveLength(20);
    expect(page.points[0].sequence).toBe(10);
    expect(page.before).toBe(10);
    expect(page.selectedId).toBe(rows[29].id);
    expect(page.points[0].previousGrades).not.toBeNull();
    expect(page.points[0].changes).toHaveLength(1);
    expect(page.points[0]).not.toHaveProperty("state");
    expect(page.points[0]).not.toHaveProperty("data");
    const older = await transaction((tx) =>
      historyPageInTransaction(tx, "owner", { before: 10 }),
    );
    expect(older.points).toHaveLength(10);
    expect(older.before).toBeNull();
    expect(older.points[0].changes).toEqual([]);
    expect(older.points[0].previousGrades).toBeNull();
  });

  test("rollback leaves the original chain and format intact", async () => {
    await expect(changeFormat("reverse-v1", true)).rejects.toThrow(
      "SIMULATED_MIGRATION_FAILURE",
    );
    const [stream] = await database
      .select()
      .from(schema.gradebookStreams)
      .where(eq(schema.gradebookStreams.id, streamId));
    expect(stream.storageFormat).toBe("forward-v1");
    const [first] = await database
      .select()
      .from(schema.gradebookRevisions)
      .where(eq(schema.gradebookRevisions.id, rows[0].id));
    expect(first.data).toEqual(states[0]);
  });

  test("migration preserves every version and timeline, and is restartable", async () => {
    const oldPage = await transaction((tx) =>
      historyPageInTransaction(tx, "owner"),
    );
    await changeFormat("reverse-v1");
    await changeFormat("reverse-v1");
    expect(
      await transaction((tx) => historyPageInTransaction(tx, "owner")),
    ).toEqual(oldPage);
    const restored = await transaction((tx) => readHistoryRange(tx, streamId));
    expect(restored.map((row) => row.state)).toEqual(states);
    const [first] = await database
      .select()
      .from(schema.gradebookRevisions)
      .where(eq(schema.gradebookRevisions.id, rows[0].id));
    expect(first.data).toBeNull();
  });

  test("latest ignores corrupt old payloads; historical reads detect them", async () => {
    const [saved] = await database
      .select()
      .from(schema.gradebookRevisions)
      .where(eq(schema.gradebookRevisions.id, rows[2].id));
    await database
      .update(schema.gradebookRevisions)
      .set({ data: null })
      .where(eq(schema.gradebookRevisions.id, rows[2].id));
    try {
      expect(
        (await transaction((tx) => readHistoryRange(tx, streamId, 29, 29)))[0]
          .state,
      ).toEqual(states[29]);
      await expect(
        transaction((tx) => readHistoryRange(tx, streamId, 0, 29)),
      ).rejects.toThrow("REVISION_CHAIN_INCOMPLETE");
    } finally {
      await database
        .update(schema.gradebookRevisions)
        .set({ data: saved.data })
        .where(eq(schema.gradebookRevisions.id, saved.id));
    }
  });

  test("direct links and absent users never expose another stream", async () => {
    expect(
      (
        await transaction((tx) =>
          historyPageInTransaction(tx, "owner", { revision: foreignRevision }),
        )
      ).unavailable,
    ).toBe(true);
    expect(
      (await transaction((tx) => historyPageInTransaction(tx, "nobody")))
        .points,
    ).toEqual([]);
    const page = await transaction((tx) =>
      historyPageInTransaction(tx, "owner", { revision: rows[12].id }),
    );
    expect(page.selectedId).toBe(rows[12].id);
    expect(page.hasNewer).toBe(true);
    expect(page.points.at(-1)?.sequence).toBe(12);
    const foreign = await database
      .select()
      .from(schema.gradebookStreams)
      .where(
        and(
          eq(schema.gradebookStreams.id, foreignStream),
          eq(schema.gradebookStreams.userId, "other"),
        ),
      );
    expect(foreign[0].storageFormat).toBe("forward-v1");
  });

  test("GPA points respect weighting and leave absent grades empty", () => {
    const current = state();
    current.classes.chemistry.displayName = "AP Chemistry";
    const weighted = timelineGrades(current);
    expect(weighted.gpa).toBe(4.3);
    expect(weighted.unweightedGpa).toBe(3.3);
    current.classes.chemistry.assignments = {};
    expect(timelineGrades(current).gpa).toBeNull();
    current.classes = {};
    expect(timelineGrades(current).gpa).toBeNull();
  });

  test("due-date edits retain unambiguous assignment identity", () => {
    const previous = state();
    const report = reportFromCanonical(previous);
    const baseline = canonicalizeReport(report);
    report.classes[0].sections[0].assignments[0].due = new Date(
      "2026-09-06T00:00:00Z",
    );
    const next = canonicalizeReport(report, baseline);
    const classId = Object.keys(baseline.classes)[0];
    expect(Object.keys(next.classes[classId].assignments)).toEqual(
      Object.keys(baseline.classes[classId].assignments),
    );
  });
  test("repeated assignment names do not steal an existing assignment ID", () => {
    const previous = canonicalizeReport(reportFromCanonical(state()));
    const report = reportFromCanonical(previous);
    const section = report.classes[0].sections[0];
    section.assignments.unshift({
      ...section.assignments[0],
      due: new Date("2026-09-06T00:00:00Z"),
    });
    const next = canonicalizeReport(report, previous);
    const classId = Object.keys(previous.classes)[0];
    const originalId = Object.keys(previous.classes[classId].assignments)[0];
    expect(Object.keys(next.classes[classId].assignments)).toHaveLength(2);
    expect(next.classes[classId].assignments[originalId].dueDate).toBe(
      previous.classes[classId].assignments[originalId].dueDate,
    );
  });
});

test("same-day changes and term/year transitions append in both storage formats", async () => {
  const { appendGradebookRevision } = await import("./revision-write");
  const { visitHistoryRange } = await import("./reconstruct");
  const { periodArchive } = await import("./periods");
  for (const format of ["forward-v1", "reverse-v1"] as const) {
    await transaction(async (tx) => {
      const owner = `archive-${format}`;
      await tx.insert(schema.user).values({
        id: owner,
        name: "Archive test",
        email: `${owner}@example.test`,
      });
      const [stream] = await tx
        .insert(schema.gradebookStreams)
        .values({
          userId: owner,
          storageFormat: format,
        })
        .returning();
      await tx.insert(schema.gradebookHeads).values({ streamId: stream.id });
      const revisions = [];
      let previous: ReturnType<typeof state> | null = null;
      for (let i = 0; i < 67; i++) {
        const current = state();
        current.term = i < 64 ? "Q4" : i === 64 ? "S2" : i === 65 ? "Q1" : "Q2";
        current.yearRange =
          i < 65 ? { min: 2025, max: 2026 } : { min: 2026, max: 2027 };
        current.classes.chemistry.assignments.a1.earned = String(i);
        const stateHash = hashGradebook(current);
        const saved = await appendGradebookRevision(tx, {
          format,
          streamId: stream.id,
          previousSequence: i - 1,
          previousState: previous,
          state: current,
          stateHash,
          observedAt: new Date(1788480000000 + i * 1000),
          sourceMessageId: null,
          sourceEmailReceivedAt: null,
        });
        await tx
          .update(schema.gradebookHeads)
          .set({
            headRevisionId: saved.revisionId,
            headSequence: saved.sequence,
            headStateHash: stateHash,
            currentState: current,
          })
          .where(eq(schema.gradebookHeads.streamId, stream.id));
        revisions.push(saved.revisionId);
        previous = current;
      }
      const restored = await readHistoryRange(tx, stream.id);
      expect(restored.map((row) => row.id)).toEqual(revisions);
      expect(
        restored.map(
          (row) => row.state.classes.chemistry.assignments.a1.earned,
        ),
      ).toEqual(Array.from({ length: 67 }, (_, i) => String(i)));
      const periods = periodArchive();
      await visitHistoryRange(tx, stream.id, periods.observe);
      expect(
        periods
          .list()
          .map(({ year, term, sequence }) => [year, term, sequence]),
      ).toEqual([
        [2026, "Q2", 66],
        [2026, "Q1", 65],
        [2025, "S2", 64],
        [2025, "Q4", 63],
      ]);
    });
  }
});

test("materialized quarters and semesters backfill and capture closeouts independently", async () => {
  const { appendGradebookRevision } = await import("./revision-write");
  const {
    catchUpPeriods,
    listStoredPeriods,
    listStoredPeriodRevisions,
    readStoredPeriodRevision,
    storePeriodObservation,
  } = await import("./period-storage");
  const migration = await Bun.file(
    `${import.meta.dir}/../../../drizzle/0005_gradebook_period_archive.sql`,
  ).text();
  await engine.exec(migration);
  await engine.exec(migration); // Explicit migration and app bootstrap can coexist.

  for (const format of ["forward-v1", "reverse-v1"] as const) {
    await transaction(async (tx) => {
      const owner = `periods-${format}`;
      await tx
        .insert(schema.user)
        .values({ id: owner, name: "Test", email: `${owner}@example.test` });
      const [stream] = await tx
        .insert(schema.gradebookStreams)
        .values({ userId: owner, storageFormat: format })
        .returning();
      await tx.insert(schema.gradebookHeads).values({ streamId: stream.id });

      const terms = [
        ["Q4", 2025, 40],
        ["Q4", 2025, 44],
        ["S2", 2025, 45],
        ["Q4", 2025, 46],
        ["Q1", 2026, 47],
        ["Q2", 2026, 48],
        ["Q2", 2026, 50],
        ["S1", 2026, 49],
      ] as const;
      const revisions = [];
      let previous: ReturnType<typeof state> | null = null;
      for (const [sequence, [term, year, mark]] of terms.entries()) {
        if (sequence === 5) {
          await catchUpPeriods(tx, stream.id);
          await catchUpPeriods(tx, stream.id);
        }
        if (sequence === 6) await catchUpPeriods(tx, stream.id); // One older writer observed Q2 during rollout.
        const sample = state();
        sample.term = term;
        sample.yearRange = { min: year, max: year + 1 };
        sample.classes.chemistry.assignments.a1.earned = String(mark);
        const observedAt = new Date(1788480000000 + sequence * 1000);
        const stateHash = hashGradebook(sample);
        const source = await appendGradebookRevision(tx, {
          format,
          streamId: stream.id,
          previousSequence: sequence - 1,
          previousState: previous,
          state: sample,
          stateHash,
          observedAt,
          sourceMessageId: null,
          sourceEmailReceivedAt: null,
        });
        if (sequence >= 6)
          await storePeriodObservation(
            tx,
            stream.id,
            {
              id: source.revisionId,
              sequence,
              observedAt,
              stateHash,
            },
            sample,
            previous,
          );
        await tx
          .update(schema.gradebookHeads)
          .set({
            headRevisionId: source.revisionId,
            headSequence: sequence,
            headStateHash: stateHash,
            currentState: sample,
          })
          .where(eq(schema.gradebookHeads.streamId, stream.id));
        revisions.push(source.revisionId);
        previous = sample;
      }
      await catchUpPeriods(tx, stream.id);
      const periods = await listStoredPeriods(tx, stream.id);
      expect(periods.map((item) => [item.year, item.term])).toEqual([
        [2026, "S1"],
        [2026, "Q2"],
        [2026, "Q1"],
        [2025, "Q4"],
        [2025, "S2"],
      ]);
      const q4 = periods.find((item) => item.term === "Q4");
      if (!q4?.periodId) throw new Error("Missing Q4 period");
      expect(q4.revisionId).toBe(revisions[3]);
      expect(q4.closeout?.revisionId).toBe(revisions[1]);
      const q2 = periods.find((item) => item.term === "Q2");
      expect(q2?.closeout?.revisionId).toBe(revisions[6]);
      const savedQ4 = await listStoredPeriodRevisions(
        tx,
        stream.id,
        q4.periodId,
        -1,
      );
      expect(savedQ4.map((row) => row.revisionId)).toEqual([
        revisions[0],
        revisions[1],
        revisions[3],
      ]);
      const first = await readStoredPeriodRevision(
        tx,
        stream.id,
        q4.periodId,
        revisions[0],
      );
      expect(first?.classes.chemistry.assignments.a1.earned).toBe("40");
      expect(
        await readStoredPeriodRevision(
          tx,
          foreignStream,
          q4.periodId,
          revisions[0],
        ),
      ).toBeNull();
      expect(
        await readStoredPeriodRevision(
          tx,
          stream.id,
          q4.periodId,
          revisions[2],
        ),
      ).toBeNull();
      expect(
        (await readHistoryRange(tx, stream.id)).map((row) => row.id),
      ).toEqual(revisions);
    });
  }
});
