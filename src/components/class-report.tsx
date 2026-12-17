"use client";

import { Calculator, User } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { classGrade } from "@/lib/grades";
import { classGradeWithoutAssignments } from "@/lib/grades/what-if";
import { useReport } from "@/lib/report/store";
import type { Class } from "@/types/report";
import { GradeChange, GradeMark } from "./grade-mark";
import { GradingMethodHelp } from "./grading-method-help";
import { SectionDisplay } from "./section-display";
import { Button } from "./ui/button";

export function ClassReport({ index }: { index: number }) {
  const report = useReport((x) => x.report);
  const loading = useReport((x) => x.loading);
  const changes = useReport((x) => x.classChanges);
  const [scenario, setScenario] = useState<{
    cls: Class;
    hidden: ReadonlySet<string>;
  }>();

  if (!report) {
    return loading
      ? "Loading your gradebook…"
      : "Open your gradebook to load this class.";
  }

  const cls = report.classes[index];

  if (!cls) {
    return "Class not found";
  }

  const percentage = classGrade(cls);
  const hidden = scenario?.cls === cls ? scenario.hidden : undefined;
  const count = hidden?.size ?? 0;
  const preview =
    count && hidden ? classGradeWithoutAssignments(cls, hidden) : null;

  function toggle(sectionIndex: number, sourceIndex: number) {
    const key = `${sectionIndex}:${sourceIndex}`;
    setScenario((previous) => {
      const next = new Set(previous?.cls === cls ? previous.hidden : undefined);
      if (!next.delete(key)) next.add(key);
      return { cls, hidden: next };
    });
  }

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5">
      <header className="space-y-4 rounded-xl border bg-card p-4 sm:p-6">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h1 className="min-w-0 wrap-break-word text-2xl font-bold tracking-tight sm:text-3xl">
            {cls.displayName}
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            <span className="sr-only">Current grade</span>
            <GradeMark percentage={percentage} />
            <GradeChange value={changes[cls.fullName]} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground">
            {cls.instructor && (
              <span className="inline-flex items-center gap-1.5">
                <User className="size-4 shrink-0" aria-hidden="true" />
                {cls.instructor}
              </span>
            )}
            <GradingMethodHelp method={cls.gradingMethod} />
          </div>
          <Button asChild size="sm" variant="outline">
            <Link
              href={`/final-calculator?course=${encodeURIComponent(cls.fullName)}`}
            >
              <Calculator /> Grade &amp; final calculator
            </Link>
          </Button>
        </div>
        <div aria-live="polite">
          {count > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/45 p-3">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-medium">What-if grade</span>
                <GradeMark percentage={preview} compact />
                <span className="text-muted-foreground">
                  {count} {count === 1 ? "assignment" : "assignments"} hidden
                </span>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setScenario(undefined)}
              >
                Reset
              </Button>
            </div>
          )}
        </div>
      </header>
      <div className="flex flex-col gap-4">
        {cls.sections.map((x, sectionIndex) => (
          <SectionDisplay
            key={`${x.name}-${x.description ?? ""}-${x.weight ?? "points"}`}
            section={x}
            cls={cls}
            preview={preview}
            isHidden={(sourceIndex) =>
              hidden?.has(`${sectionIndex}:${sourceIndex}`) ?? false
            }
            onToggle={(sourceIndex) => toggle(sectionIndex, sourceIndex)}
          />
        ))}
      </div>
    </div>
  );
}
