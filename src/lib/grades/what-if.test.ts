import { expect, test } from "bun:test";
import type { Assignment, Class } from "@/types/report";
import { classGrade } from ".";
import { classGradeWithoutAssignments } from "./what-if";

const row = (
  sourceIndex: number,
  points: number,
  maxPoints: number,
): Assignment => ({
  sourceIndex,
  points,
  maxPoints,
  due: new Date(0),
  name: "Assignment",
  status: "valid",
});

const course: Class = {
  displayName: "Example",
  fullName: "EXAMPLE",
  instructor: "Teacher",
  gradingMethod: "points",
  roundingPrecision: 2,
  sections: [
    {
      name: "Homework",
      weight: 0.25,
      assignments: [row(0, 0, 10), row(1, 10, 10)],
    },
    { name: "Tests", weight: 0.75, assignments: [row(0, 80, 100)] },
  ],
};

test("hides a specific row, not all rows with that index", () => {
  expect(classGradeWithoutAssignments(course, new Set(["0:0"]))).toBeCloseTo(
    90 / 110,
  );
  expect(classGrade(course)).toBeCloseTo(90 / 120);
  expect(classGradeWithoutAssignments(course, new Set())).toBeCloseTo(
    classGrade(course),
  );
});

test.each(["percent", "mixed"] as const)(
  "renormalizes weights after hiding the entire %s category",
  (gradingMethod) => {
    const cls = { ...course, gradingMethod };
    expect(
      classGradeWithoutAssignments(cls, new Set(["0:0", "0:1"])),
    ).toBeCloseTo(0.8);
  },
);

test("supports hiding missing work and extra credit and leaves no-work previews ungraded", () => {
  const cls = {
    ...course,
    sections: [
      {
        name: "All work",
        assignments: [
          { ...row(0, 0, 10), maxPoints: 10, status: "missing" as const },
          row(1, 8, 10),
          row(2, 2, 0),
        ],
      },
    ],
  };
  expect(classGradeWithoutAssignments(cls, new Set(["0:0"]))).toBe(1);
  expect(classGradeWithoutAssignments(cls, new Set(["0:0", "0:2"]))).toBe(0.8);
  expect(
    classGradeWithoutAssignments(cls, new Set(["0:0", "0:1", "0:2"])),
  ).toBeNaN();
});
