import type { Class } from "@/types/report";
import { classGrade } from ".";

export function classGradeWithoutAssignments(
  cls: Class,
  hidden: ReadonlySet<string>,
): number {
  return classGrade({
    ...cls,
    sections: cls.sections.map((section, index) => ({
      ...section,
      assignments: section.assignments.filter(
        ({ sourceIndex }) => !hidden.has(`${index}:${sourceIndex}`),
      ),
    })),
  });
}
