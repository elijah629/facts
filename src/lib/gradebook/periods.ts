import { calculateGradebook } from "./projection";
import type { GradebookState } from "./types";

export type GradePeriod = {
  revisionId: string;
  sequence: number;
  observedAt: string;
  term: string;
  year: number;
  endYear: number;
  classes: {
    id: string;
    name: string;
    fullName: string;
    letter: string | null;
  }[];
};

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
      const classes = calculateGradebook(state).classes.map(
        ({ id, name, fullName, letter }) => ({ id, name, fullName, letter }),
      );
      periods.set(key, {
        revisionId: row.id,
        sequence: row.sequence,
        observedAt: row.observedAt.toISOString(),
        year,
        endYear,
        term,
        classes,
      });
    },
    list() {
      return [...periods.values()].sort(
        (a, b) => b.year - a.year || b.sequence - a.sequence,
      );
    },
  };
}
