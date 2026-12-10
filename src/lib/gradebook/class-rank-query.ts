import { sql } from "drizzle-orm";
import { gradebookHeads, gradebookStreams } from "@/lib/db/schema";
import {
  CLASS_RANK_CONSENT_VERSION,
  CLASS_RANK_FRESH_DAYS,
} from "./class-rank-projection";

export function classRankCutoff(now: Date) {
  return new Date(now.getTime() - CLASS_RANK_FRESH_DAYS * 86_400_000);
}

export function classRankQuery(userId: string, now: Date) {
  const cutoff = classRankCutoff(now).toISOString();
  return sql`
    with viewer as (
      select h.rank_cohort, h.rank_student_key,
        mine.section, mine."fullName", mine.score
      from ${gradebookStreams} s
      join ${gradebookHeads} h on h.stream_id = s.id
      cross join lateral jsonb_to_recordset(h.class_rank_scores)
        as mine(section text, "fullName" text, score integer)
      where s.user_id = ${userId}
        and h.class_rank_consent_key = (${CLASS_RANK_CONSENT_VERSION} || ':' || h.rank_student_key)
        and h.last_successful_fetch_at >= ${cutoff}::timestamptz
        and h.last_error_code is null
    ), distinct_students as (
      select v.section, v.rank_student_key as viewer_key, v."fullName",
        v.score as viewer_score, h.rank_student_key, min(peer.score) as score
      from viewer v
      join ${gradebookHeads} h on h.rank_cohort = v.rank_cohort
      cross join lateral jsonb_to_recordset(h.class_rank_scores)
        as peer(section text, score integer)
      where peer.section = v.section
        and h.class_rank_consent_key = (${CLASS_RANK_CONSENT_VERSION} || ':' || h.rank_student_key)
        and h.last_successful_fetch_at >= ${cutoff}::timestamptz
        and h.last_error_code is null
      group by v.section, v.rank_student_key, v."fullName", v.score, h.rank_student_key
      having min(peer.score) = max(peer.score)
    )
    select "fullName",
      (1 + count(*) filter (where score > viewer_score))::int as rank,
      count(*)::int as total,
      count(*) filter (where score = viewer_score) > 1 as tied
    from distinct_students
    group by section, "fullName"
    having bool_or(rank_student_key = viewer_key and score = viewer_score)
  `;
}
