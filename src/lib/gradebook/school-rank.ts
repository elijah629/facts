import { sql } from "drizzle-orm";
import { gradebookHeads, gradebookStreams } from "@/lib/db/schema";
import {
  SCHOOL_RANK_MAX_AGE_MS,
  SCHOOL_RANK_MINIMUM,
  SCHOOL_RANK_VERSION,
} from "./school-rank-projection";

export type SchoolRank = {
  rank: number;
  total: number;
  percentile: number;
};
export type StandingScope = "school" | "grade";

// Grade level is not included in the parsed FACTS header. Only use unambiguous
// English 9–12 titles or the observed Garces AP English Language course code.
// This is an estimate from coursework, not a verified enrollment grade level.
export function schoolRankQuery(
  userId: string,
  now: Date,
  scope: StandingScope = "school",
) {
  const freshSince = new Date(
    now.getTime() - SCHOOL_RANK_MAX_AGE_MS,
  ).toISOString();
  const prefix = `["${SCHOOL_RANK_VERSION}",%`;
  return sql`
    with viewer as (
      select h.rank_cohort, h.rank_student_key, h.rank_gpa
      from ${gradebookStreams} s
      join ${gradebookHeads} h on h.stream_id = s.id
      where s.user_id = ${userId}
        and h.last_successful_fetch_at >= ${freshSince}::timestamptz
        and h.rank_cohort like ${prefix}
        and h.rank_student_key is not null and h.rank_gpa is not null
    ), reports as (
      select h.rank_student_key, h.rank_gpa, g.grade_level
      from viewer v
      join ${gradebookHeads} h on h.rank_cohort = v.rank_cohort
      left join lateral (
        select case when count(distinct evidence.level) = 1
          then min(evidence.level) end as grade_level
        from (
          select case
            when c.value->>'displayName' ~* '^English[[:space:]]+(9|10|11|12)([[:space:]]|$)'
              then substring(c.value->>'displayName' from '[0-9]+')::int
            when h.rank_cohort like '["weighted-v1","gmhs-ca",%'
              and c.value->>'name' ~ '^ENG 309([[:space:]]|$)'
              and c.value->>'displayName' ~* 'English Language'
              then 11
          end as level
          from jsonb_each(coalesce(h.current_state->'classes', '{}'::jsonb)) c
        ) evidence
      ) g on true
      where h.last_successful_fetch_at >= ${freshSince}::timestamptz
        and h.rank_student_key is not null and h.rank_gpa is not null
    ), students as (
      select rank_student_key, min(rank_gpa) as gpa,
        case when count(grade_level) = count(*) and min(grade_level) = max(grade_level)
          then min(grade_level) end as grade_level
      from reports
      group by rank_student_key
      having min(rank_gpa) = max(rank_gpa)
    )
    select
      (1 + count(*) filter (where other.gpa > me.gpa))::int as rank,
      count(*)::int as total,
      round(100.0 * (
        count(*) filter (where other.gpa < me.gpa) +
        0.5 * (count(*) filter (where other.gpa = me.gpa) - 1)
      ) / nullif(count(*) - 1, 0))::int as percentile
    from viewer v
    join students me on me.rank_student_key = v.rank_student_key and me.gpa = v.rank_gpa
    cross join students other
    where ${scope === "grade"} = false or other.grade_level = me.grade_level
    having count(*) >= ${SCHOOL_RANK_MINIMUM}
  `;
}
