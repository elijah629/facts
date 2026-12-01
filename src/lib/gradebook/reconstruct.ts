import { and, asc, desc, eq, gte, lte } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { databaseRead } from "@/lib/db/read";
import {
  gradebookHeads,
  gradebookRevisions,
  gradebookStreams,
} from "@/lib/db/schema";
import { historyWalker, type RevisionRow, walkHistory } from "./history-chain";
import { unpackGradebook } from "./packed";
import type { GradebookDelta, GradebookState } from "./types";

export type { RevisionRow } from "./history-chain";
export type HistoryTransaction = Parameters<
  Parameters<typeof db.transaction>[0]
>[0];

export function reconstructRows(rows: RevisionRow[]): GradebookState {
  let state: GradebookState | undefined;
  walkHistory(rows, "forward-v1", null, (_, current) => {
    state = current;
  });
  if (!state) throw new Error("GRADEBOOK_HAS_NO_REVISIONS");
  return state;
}

export function reconstructHistoryRows(rows: RevisionRow[]) {
  const result: Array<RevisionRow & { state: GradebookState }> = [];
  walkHistory(rows, "forward-v1", null, (row, state) =>
    result.push({ ...row, state }),
  );
  return result;
}

export async function readHistoryHead(
  tx: HistoryTransaction,
  owner: { userId: string } | { streamId: string },
) {
  const [head] = await tx
    .select({
      streamId: gradebookStreams.id,
      storageFormat: gradebookStreams.storageFormat,
      currentState: gradebookHeads.currentState,
      headSequence: gradebookHeads.headSequence,
      headStateHash: gradebookHeads.headStateHash,
      headRevisionId: gradebookHeads.headRevisionId,
    })
    .from(gradebookStreams)
    .innerJoin(gradebookHeads, eq(gradebookHeads.streamId, gradebookStreams.id))
    .where(
      "userId" in owner
        ? eq(gradebookStreams.userId, owner.userId)
        : eq(gradebookStreams.id, owner.streamId),
    )
    .limit(1);
  return head;
}

// Use within a repeatable-read transaction so sync cannot mix head and delta versions.
export async function readHistoryRange(
  tx: HistoryTransaction,
  streamId: string,
  from = 0,
  to?: number,
  knownHead?: Awaited<ReturnType<typeof readHistoryHead>>,
) {
  const result: Array<RevisionRow & { state: GradebookState }> = [];
  await visitHistoryRange(
    tx,
    streamId,
    (row, state) => {
      result.push({ ...row, state });
    },
    from,
    to,
    knownHead,
  );
  return result.sort((a, b) => a.sequence - b.sequence);
}

export async function visitHistoryRange(
  tx: HistoryTransaction,
  streamId: string,
  visit: (row: RevisionRow, state: GradebookState) => void | Promise<void>,
  from = 0,
  to?: number,
  knownHead?: Awaited<ReturnType<typeof readHistoryHead>>,
) {
  const head = knownHead ?? (await readHistoryHead(tx, { streamId }));
  if (!head || head.headSequence < 0) return;
  const upper = Math.min(to ?? head.headSequence, head.headSequence);
  if (from > upper) return;
  const reverse = head.storageFormat === "reverse-v1";
  const accept = historyWalker(head.storageFormat, head);
  // Bound query and decode memory, even as the number of observations grows.
  const batchSize = 64;
  const last = reverse ? from : upper;
  let cursor = reverse ? head.headSequence : 0;
  let count = 0;
  while (reverse ? cursor >= last : cursor <= last) {
    const rows = await tx
      .select({
        id: gradebookRevisions.id,
        sequence: gradebookRevisions.sequence,
        kind: gradebookRevisions.kind,
        data: gradebookRevisions.data,
        packedDelta: gradebookRevisions.packedDelta,
        windowStartedAt: gradebookRevisions.windowStartedAt,
        observedAt: gradebookRevisions.observedAt,
        stateHash: gradebookRevisions.stateHash,
        sourceEmailReceivedAt: gradebookRevisions.sourceEmailReceivedAt,
      })
      .from(gradebookRevisions)
      .where(
        and(
          eq(gradebookRevisions.streamId, streamId),
          gte(gradebookRevisions.sequence, reverse ? last : cursor),
          lte(gradebookRevisions.sequence, reverse ? cursor : last),
        ),
      )
      .orderBy(
        reverse
          ? desc(gradebookRevisions.sequence)
          : asc(gradebookRevisions.sequence),
      )
      .limit(batchSize);
    if (!rows.length) throw new Error("REVISION_CHAIN_INCOMPLETE");
    for (const { packedDelta, ...stored } of rows) {
      const row = {
        ...stored,
        data: packedDelta
          ? unpackGradebook<GradebookDelta>(packedDelta)
          : stored.data,
      };
      const state = accept(row);
      if (row.sequence >= from && row.sequence <= upper) {
        count++;
        const result = visit(row, state);
        if (result) await result;
      }
    }
    cursor = rows[rows.length - 1].sequence + (reverse ? -1 : 1);
  }
  if (count !== upper - from + 1) throw new Error("REVISION_CHAIN_INCOMPLETE");
}

export async function reconstructRevision(
  revisionId: string,
): Promise<GradebookState> {
  return databaseRead(() =>
    db.transaction(
      async (tx) => {
        const [row] = await tx
          .select()
          .from(gradebookRevisions)
          .where(eq(gradebookRevisions.id, revisionId));
        if (!row) throw new Error("REVISION_NOT_FOUND");
        const [result] = await readHistoryRange(
          tx,
          row.streamId,
          row.sequence,
          row.sequence,
        );
        if (!result) throw new Error("REVISION_NOT_FOUND");
        return result.state;
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    ),
  );
}

export async function reconstructLatest(
  streamId: string,
): Promise<GradebookState> {
  return databaseRead(() =>
    db.transaction(
      async (tx) => {
        const [head] = await tx
          .select()
          .from(gradebookHeads)
          .where(eq(gradebookHeads.streamId, streamId));
        if (!head) throw new Error("GRADEBOOK_HAS_NO_REVISIONS");
        const [result] = await readHistoryRange(
          tx,
          streamId,
          head.headSequence,
        );
        if (!result) throw new Error("GRADEBOOK_HAS_NO_REVISIONS");
        return result.state;
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    ),
  );
}

export async function reconstructAt(
  streamId: string,
  timestamp: Date,
): Promise<GradebookState> {
  return databaseRead(() =>
    db.transaction(
      async (tx) => {
        const [row] = await tx
          .select({ sequence: gradebookRevisions.sequence })
          .from(gradebookRevisions)
          .where(
            and(
              eq(gradebookRevisions.streamId, streamId),
              lte(gradebookRevisions.observedAt, timestamp),
            ),
          )
          .orderBy(
            desc(gradebookRevisions.observedAt),
            desc(gradebookRevisions.sequence),
          )
          .limit(1);
        if (!row) throw new Error("REVISION_NOT_FOUND_AT_TIMESTAMP");
        const [result] = await readHistoryRange(
          tx,
          streamId,
          row.sequence,
          row.sequence,
        );
        if (!result) throw new Error("REVISION_NOT_FOUND_AT_TIMESTAMP");
        return result.state;
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    ),
  );
}
