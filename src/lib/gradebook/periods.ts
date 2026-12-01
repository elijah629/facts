import { calculateGradebook } from "./projection";
import type { GradebookState } from "./types";

export type GradePeriod = {
  periodId?: string;
  revisionId: string;
  sequence: number;
  observedAt: string;
  term: string;
  year: number;
  endYear: number;
  classes: PeriodMark[];
  closeout?: {
    revisionId: string;
    closedAt: string;
    classes: PeriodMark[];
  } | null;
};

type PeriodMark = {
  id: string;
  name: string;
  fullName: string;
  letter: string | null;
};

export function periodMarks(state: GradebookState): PeriodMark[] {
  return calculateGradebook(state).classes.map(
    ({ id, name, fullName, letter }) => ({
      id,
      name,
      fullName,
      letter,
    }),
  );
}

export function periodArchive() {
  const periods = new Map<string, GradePeriod>();
  return {
    observe(
      row: { id: string; sequence: number; observedAt: Date },
      state: GradebookState,
    ) {
      const { min: year, max: endYear } = state.yearRange;
      const term = state.term;
      const key = JSON.stringify([year, endYear, term]);
      if ((periods.get(key)?.sequence ?? -1) >= row.sequence) return;
      periods.set(key, {
        revisionId: row.id,
        sequence: row.sequence,
        observedAt: row.observedAt.toISOString(),
        year,
        endYear,
        term,
        classes: periodMarks(state),
      });
    },
    list() {
      return [...periods.values()].sort(
        (a, b) => b.year - a.year || b.sequence - a.sequence,
      );
    },
  };
}
