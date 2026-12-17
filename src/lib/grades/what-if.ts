import type { Assignment, Class, Section } from "@/types/report";

export type WhatIfAssignment = Assignment & { ignore: boolean };

export function whatIfAssignmentKey(section: Section, assignment: Assignment) {
  return JSON.stringify([
    section.name,
    section.description,
    assignment.sourceIndex,
    assignment.name,
    assignment.description,
    assignment.due,
  ]);
}

export function gradebookWhatIf(cls: Class, hidden: ReadonlySet<string>) {
  const sections = cls.sections.map((section) => ({
    ...section,
    assignments: section.assignments.map(
      (assignment): WhatIfAssignment => ({
        ...assignment,
        ignore:
          assignment.status !== "excuse" &&
          hidden.has(whatIfAssignmentKey(section, assignment)),
      }),
    ),
  }));

  let count = 0;
  const counted = {
    ...cls,
    sections: sections.map((section) => ({
      ...section,
      assignments: section.assignments.filter(({ ignore }) => {
        if (ignore) count++;
        return !ignore;
      }),
    })),
  };

  return { sections, counted, count };
}

export function readWhatIfSession(key: string): ReadonlySet<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const values: unknown = JSON.parse(
      window.sessionStorage.getItem(key) ?? "[]",
    );
    if (Array.isArray(values)) {
      return new Set(
        values.filter((value): value is string => typeof value === "string"),
      );
    }
  } catch {
    // The preview still works in memory if session storage is blocked.
  }
  return new Set();
}

export function writeWhatIfSession(key: string, hidden: ReadonlySet<string>) {
  try {
    if (hidden.size) {
      window.sessionStorage.setItem(key, JSON.stringify([...hidden]));
    } else {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // Storage is optional; the current view can still use the in-memory flags.
  }
}
