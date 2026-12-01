import { gradebookRevisions } from "@/lib/db/schema";
import { diffGradebooks } from "./diff";
import type { HistoryFormat } from "./history-chain";
import { packGradebook } from "./packed";
import type { HistoryTransaction } from "./reconstruct";
import type { GradebookState } from "./types";

// Caller must hold the stream's head lock and advance the head in this transaction.
export async function appendGradebookRevision(
  tx: HistoryTransaction,
  input: {
    format: HistoryFormat;
    streamId: string;
    previousSequence: number;
    previousState: GradebookState | null;
    state: GradebookState;
    stateHash: string;
    observedAt: Date;
    sourceMessageId: string | null;
    sourceEmailReceivedAt: Date | null;
  },
) {
  const { previousState, state, format } = input;
  const delta = previousState ? diffGradebooks(previousState, state) : null;
  const sequence = input.previousSequence + 1;
  const packedDelta =
    delta && previousState
      ? packGradebook(
          format === "reverse-v1"
            ? diffGradebooks(state, previousState)
            : delta,
        )
      : null;
  const [revision] = await tx
    .insert(gradebookRevisions)
    .values({
      streamId: input.streamId,
      stateHash: input.stateHash,
      observedAt: input.observedAt,
      sourceMessageId: input.sourceMessageId,
      sourceEmailReceivedAt: input.sourceEmailReceivedAt,
      sequence,
      kind: delta ? "delta" : "initial",
      data: !delta && format === "forward-v1" ? state : null,
      packedDelta,
    })
    .returning({ id: gradebookRevisions.id });
  return { revisionId: revision.id, sequence, delta };
}
