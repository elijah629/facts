import { classGrade } from "@/lib/grades";
import { periodFromFullName } from "@/lib/report/class-order";
import type { Class, Report } from "@/types/report";

export const CLASS_RANK_CONSENT_VERSION = "all-sizes-v2";

export function classRankConsentKey(studentKey: string) {
  return `${CLASS_RANK_CONSENT_VERSION}:${studentKey}`;
}
export const CLASS_RANK_FRESH_DAYS = 7;

export type ClassRankScore = {
  section: string;
  fullName: string;
  score: number;
};

export type ClassRank = {
  fullName: string;
  rank: number;
  total: number;
  tied: boolean;
};

export type ClassRankStatus = "off" | "waiting" | "active";

export type ClassRankResponse = {
  status: ClassRankStatus;
  eligible: boolean;
  ranks: ClassRank[];
  freshDays: number;
};

function normalize(value: string) {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

function nameParts(name: string) {
  return normalize(name)
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .sort()
    .join(" ");
}

export function canRankSchoolReport(
  account: { email: string; emailVerified: boolean; name: string },
  cohort: string,
  studentName: string,
) {
  // School-managed Google login plus matching report name. A forwarded FACTS
  // report alone does not let a personal Gmail account opt a student in.
  const reportName = nameParts(studentName);
  return (
    account.emailVerified &&
    /@mygarces\.org$/i.test(account.email) &&
    cohort.startsWith('["gmhs-ca",') &&
    reportName.includes(" ") &&
    nameParts(account.name) === reportName
  );
}

function sectionKey(course: Class) {
  const period = periodFromFullName(course.fullName);
  const code = normalize(course.fullName.replace(/[-–—]\s*\d+\s*$/, ""));
  const teacher = normalize(course.instructor);
  return period && code && teacher
    ? JSON.stringify([code, period, teacher])
    : null;
}

// Course identity and grade come only from the saved FACTS report.
export function projectClassRankScores(report: Pick<Report, "classes">) {
  const sections = new Map<string, ClassRankScore | null>();
  for (const course of report.classes) {
    const section = sectionKey(course);
    if (!section) continue;
    const score = Math.round(classGrade(course) * 10_000);
    if (sections.has(section)) sections.set(section, null);
    else if (Number.isSafeInteger(score) && Math.abs(score) <= 2_147_483_647) {
      sections.set(section, { section, fullName: course.fullName, score });
    } else sections.set(section, null);
  }
  return [...sections.values()].filter(
    (score): score is ClassRankScore => score !== null,
  );
}
