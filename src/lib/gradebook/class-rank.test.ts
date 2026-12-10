import { expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { PgDialect } from "drizzle-orm/pg-core";
import type { Class } from "@/types/report";
import {
  canRankSchoolReport,
  classRankConsentKey,
  projectClassRankScores,
} from "./class-rank-projection";
import { classRankQuery } from "./class-rank-query";

test("only the verified Garces account matching the report can join", () => {
  const user = {
    email: "student@mygarces.org",
    emailVerified: true,
    name: "Zoë Sample",
  };
  const cohort = '["gmhs-ca",2026,2027,"1"]';
  expect(canRankSchoolReport(user, cohort, "Sample, Zoe")).toBe(true);
  expect(canRankSchoolReport(user, cohort, "Someone Else")).toBe(false);
  expect(
    canRankSchoolReport(
      { ...user, email: "student@gmail.com" },
      cohort,
      "Zoë Sample",
    ),
  ).toBe(false);
  expect(
    canRankSchoolReport(
      { ...user, emailVerified: false },
      cohort,
      "Zoë Sample",
    ),
  ).toBe(false);
  expect(
    canRankSchoolReport(user, '["other",2026,2027,"1"]', "Zoë Sample"),
  ).toBe(false);
});

test("scores use the FACTS course, teacher and period, not class titles", () => {
  const course: Class = {
    fullName: "ARTV 105 – 2",
    displayName: "Ag Mechanics",
    instructor: "A. Teacher",
    gradingMethod: "points",
    roundingPrecision: 2,
    sections: [
      {
        name: "Projects",
        assignments: [
          {
            name: "Project",
            status: "valid",
            points: 39,
            maxPoints: 40,
            due: new Date(),
            sourceIndex: 0,
          },
        ],
      },
    ],
  };
  const [base, period, teacher] = projectClassRankScores({
    classes: [
      course,
      { ...course, fullName: "ARTV 105 - 3" },
      { ...course, instructor: "B. Teacher" },
      { ...course, fullName: "Other - 2", sections: [] },
      { ...course, fullName: "No period" },
      { ...course, fullName: "Unknown - 2", instructor: "" },
    ],
  });
  expect(base.score).toBe(9750);
  expect(base.section).toBe('["artv 105",2,"a. teacher"]');
  expect(new Set([base.section, period.section, teacher.section]).size).toBe(3);
  expect(
    projectClassRankScores({
      classes: [
        course,
        { ...course, fullName: " artv 105-02", displayName: "Shop" },
      ],
    }),
  ).toEqual([]);
});

test("rank is private, honors ties, and excludes opted-out, stale and unrelated students", async () => {
  const db = new PGlite();
  const now = new Date("2026-12-10T00:00:00Z");
  const dialect = new PgDialect();
  async function ranks(userId: string) {
    const { sql, params } = dialect.sqlToQuery(classRankQuery(userId, now));
    return (await db.query(sql, params)).rows;
  }
  const add = (
    id: string,
    student: string,
    {
      cohort = "school-a-term-1",
      date = "2026-12-09",
      consent = classRankConsentKey(student),
      error = null as string | null,
      section = "ag-2",
      marks = 9999,
    } = {},
  ) =>
    db.query(
      "insert into gradebook_heads values ($1, $2, $3, $4, $5, $6, $7)",
      [
        id,
        cohort,
        student,
        date,
        error,
        consent,
        JSON.stringify([
          {
            section,
            fullName: section === "ag-2" ? "ARTV 105 - 2" : "ARTV 105 - 3",
            score: marks,
          },
          { section: "english-6", fullName: "ENG 201 - 6", score: 7000 },
        ]),
      ],
    );
  try {
    await db.exec(`
      create table gradebook_streams (id text primary key, user_id text unique not null);
      create table gradebook_heads (
        stream_id text primary key,
        rank_cohort text,
        rank_student_key text,
        last_successful_fetch_at timestamptz,
        last_error_code text
      );
    `);
    await db.exec(
      await Bun.file(
        `${import.meta.dir}/../../../drizzle/0006_class_rank_consent.sql`,
      ).text(),
    );
    await db.exec(`
      insert into gradebook_streams select 'account-' || i, 'account-' || i from generate_series(1, 18) i;
    `);
    for (let i = 1; i <= 10; i++) {
      await add(`account-${i}`, `student-${i}`, {
        marks: Math.min(9, i) * 1000,
      });
    }
    await add("account-11", "student-11", { section: "ag-3" });
    await add("account-12", "student-12", { cohort: "school-b-term-1" });
    await add("account-13", "student-13", { cohort: "school-a-term-2" });
    await add("account-14", "student-14", { date: "2026-12-02" });
    await add("account-15", "student-1", { marks: 1000 });
    await add("account-16", "student-16", { consent: "old-student-identity" });
    await add("account-17", "student-17", { error: "SYNC_FAILED" });
    await add("account-18", "student-18", { consent: "student-18" });
    const ag = async (id: string) =>
      (await ranks(id)).filter(
        (r) => (r as { fullName: string }).fullName === "ARTV 105 - 2",
      );
    expect(await ag("account-8")).toEqual([
      { fullName: "ARTV 105 - 2", rank: 3, total: 10, tied: false },
    ]);
    expect(await ag("account-9")).toEqual([
      { fullName: "ARTV 105 - 2", rank: 1, total: 10, tied: true },
    ]);
    expect(await ranks("account-8")).toHaveLength(2);
    expect(await ranks("account-16")).toEqual([]);
    expect(await ranks("not-enrolled")).toEqual([]);
    expect(await ranks("account-18")).toEqual([]);
    expect(await ag("account-11")).toEqual([]);
    expect(await ranks("account-11")).toContainEqual({
      fullName: "ARTV 105 - 3",
      rank: 1,
      total: 1,
      tied: false,
    });
    // With conflicting copies, the student is not counted; the remaining students still rank.
    await db.exec(`update gradebook_heads set class_rank_scores =
      jsonb_set(class_rank_scores, '{0,score}', '7777') where stream_id = 'account-15'`);
    expect(await ag("account-8")).toEqual([
      { fullName: "ARTV 105 - 2", rank: 3, total: 9, tied: false },
    ]);
    await db.exec(
      `update gradebook_heads set class_rank_consent_key = null, class_rank_scores = null where stream_id in ('account-15','account-9')`,
    );
    expect(await ranks("account-9")).toEqual([]);
    expect(await ag("account-8")).toEqual([
      { fullName: "ARTV 105 - 2", rank: 2, total: 9, tied: false },
    ]);
  } finally {
    await db.close();
  }
});
