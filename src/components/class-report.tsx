"use client";

import { Calculator, User } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { classGrade, sectionGradePoints } from "@/lib/grades";
import { formatGrade } from "@/lib/grades/display";
import {
  gradebookWhatIf,
  readWhatIfSession,
  whatIfAssignmentKey,
  writeWhatIfSession,
} from "@/lib/grades/what-if";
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

  if (!report) {
    return loading
      ? "Loading your gradebook…"
      : "Open your gradebook to load this class.";
  }

  const cls = report.classes[index];

  if (!cls) {
    return "Class not found";
  }

  const sessionKey = `facts:grade-preview:v1:${JSON.stringify([
    report.for,
    report.yearRange,
    report.term,
    cls.fullName,
  ])}`;
  return (
    <ClassReportView
      key={sessionKey}
      sessionKey={sessionKey}
      cls={cls}
      change={changes[cls.fullName]}
    />
  );
}

function ClassReportView({
  sessionKey,
  cls,
  change,
}: {
  sessionKey: string;
  cls: Class;
  change?: number;
}) {
  const [hidden, setHidden] = useState(() => readWhatIfSession(sessionKey));
  const { sections, counted, count } = gradebookWhatIf(cls, hidden);
  const percentage = classGrade(counted);
  const possiblePoints = counted.sections.reduce(
    (sum, section) => sum + sectionGradePoints(section).possiblePoints,
    0,
  );

  function updateHidden(next: ReadonlySet<string>) {
    setHidden(next);
    writeWhatIfSession(sessionKey, next);
  }

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5">
      <header className="space-y-4 rounded-xl border bg-card p-4 sm:p-6">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h1 className="min-w-0 wrap-break-word text-2xl font-bold tracking-tight sm:text-3xl">
            {cls.displayName}
          </h1>
          <div className="flex flex-wrap items-center gap-2" aria-live="polite">
            <span className="sr-only">
              {count ? "What-if grade" : "Current grade"}
            </span>
            <GradeMark percentage={percentage} />
            {!count && <GradeChange value={change} />}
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
                <span className="text-muted-foreground">
                  Recorded grade: {formatGrade(classGrade(cls))}
                </span>
                <span className="text-muted-foreground">
                  {count} {count === 1 ? "assignment" : "assignments"} hidden
                </span>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => updateHidden(new Set())}
              >
                Reset
              </Button>
            </div>
          )}
        </div>
      </header>
      <div className="flex flex-col gap-4">
        {sections.map((section, sectionIndex) => (
          <SectionDisplay
            key={`${section.name}-${section.description ?? ""}-${section.weight ?? "points"}`}
            section={counted.sections[sectionIndex]}
            assignments={section.assignments}
            cls={counted}
            classPossiblePoints={possiblePoints}
            onToggle={(assignment) => {
              const key = whatIfAssignmentKey(section, assignment);
              const next = new Set(hidden);
              if (!next.delete(key)) next.add(key);
              updateHidden(next);
            }}
          />
        ))}
      </div>
    </div>
  );
}
