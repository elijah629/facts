import { applyGradebookDelta } from "./apply-delta";
import { diffGradebooks } from "./diff";
import { hashGradebook } from "./hash";
import type { GradebookDelta, GradebookState } from "./types";

export type HistoryFormat = "forward-v1" | "reverse-v1";
export interface RevisionRow {
  id: string;
  sequence: number;
  kind: "initial" | "delta";
  data: GradebookState | GradebookDelta | null;
  observedAt: Date;
  stateHash: string;
  sourceEmailReceivedAt?: Date | null;
  windowStartedAt?: Date | null;
}
export interface HistoryHead {
  currentState: GradebookState | null;
  headSequence: number;
  headStateHash: string | null;
  headRevisionId: string | null;
}

function verify(state: GradebookState, hash: string | null) {
  if (!hash || hashGradebook(state) !== hash)
    throw new Error("REVISION_INTEGRITY_CHECK_FAILED");
}

// A walker retains only the current state and the next inverse delta.
export function historyWalker(format: HistoryFormat, head: HistoryHead | null) {
  let current: GradebookState | undefined;
  let inverse: GradebookDelta | null = null;
  const reverse = format === "reverse-v1";
  let sequence = reverse ? (head?.headSequence ?? -1) : 0;
  return (row: RevisionRow): GradebookState => {
    const initial = row.sequence === 0;
    if (
      row.sequence !== sequence ||
      row.kind !== (initial ? "initial" : "delta") ||
      (reverse && initial ? row.data !== null : row.data === null)
    )
      throw new Error("REVISION_CHAIN_INCOMPLETE");
    if (reverse) {
      if (!current) {
        if (!head?.currentState || row.id !== head.headRevisionId)
          throw new Error("REVISION_CHAIN_INCOMPLETE");
        current = structuredClone(head.currentState);
        verify(current, head.headStateHash);
      } else {
        if (!inverse) throw new Error("REVISION_CHAIN_INCOMPLETE");
        current = applyGradebookDelta(current, inverse);
      }
      inverse = row.data as GradebookDelta | null;
      sequence--;
    } else {
      current = current
        ? applyGradebookDelta(current, row.data as GradebookDelta)
        : structuredClone(row.data as GradebookState);
      sequence++;
    }
    verify(current, row.stateHash);
    return current;
  };
}

// Rows must be ascending for forward storage and descending for reverse storage.
export function walkHistory(
  rows: RevisionRow[],
  format: HistoryFormat,
  head: HistoryHead | null,
  visit: (row: RevisionRow, state: GradebookState) => void,
) {
  if (!rows.length) throw new Error("GRADEBOOK_HAS_NO_REVISIONS");
  const accept = historyWalker(format, head);
  for (const row of rows) visit(row, accept(row));
}

// Produces a checked, lossless conversion while preserving revision identity.
export function convertHistory(
  rows: RevisionRow[],
  format: HistoryFormat,
  head: HistoryHead,
  target: HistoryFormat,
): RevisionRow[] {
  const ordered = [...rows].sort((a, b) => a.sequence - b.sequence);
  if (
    ordered[0]?.sequence !== 0 ||
    ordered.at(-1)?.sequence !== head.headSequence ||
    ordered.at(-1)?.id !== head.headRevisionId ||
    !head.currentState
  )
    throw new Error("REVISION_CHAIN_INCOMPLETE");
  verify(head.currentState, head.headStateHash);
  const result: RevisionRow[] = [];
  let adjacent: { row: RevisionRow; state: GradebookState } | undefined;
  walkHistory(
    format === "reverse-v1" ? [...ordered].reverse() : ordered,
    format,
    head,
    (row, state) => {
      if (row.sequence === head.headSequence) verify(state, head.headStateHash);
      if (format === target) result.push(row);
      else if (target === "reverse-v1") {
        result.push({
          ...row,
          data: adjacent ? diffGradebooks(state, adjacent.state) : null,
        });
      } else {
        if (adjacent)
          result.push({
            ...adjacent.row,
            data: diffGradebooks(state, adjacent.state),
          });
        if (row.sequence === 0) result.push({ ...row, data: state });
      }
      adjacent = { row, state };
    },
  );
  result.sort((a, b) => a.sequence - b.sequence);
  walkHistory(
    target === "reverse-v1" ? [...result].reverse() : result,
    target,
    head,
    () => {},
  );
  return result;
}
