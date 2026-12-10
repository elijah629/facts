import { eq, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { currentSession } from "@/lib/auth/session";
import { ensureClassRankSchema } from "@/lib/db/class-rank-schema";
import { db } from "@/lib/db/client";
import { databaseRead } from "@/lib/db/read";
import { gradebookHeads, gradebookStreams } from "@/lib/db/schema";
import { requiredEnv } from "@/lib/env";
import {
  CLASS_RANK_CONSENT_VERSION,
  CLASS_RANK_FRESH_DAYS,
  type ClassRank,
  type ClassRankResponse,
  canRankSchoolReport,
  classRankConsentKey,
  projectClassRankScores,
} from "@/lib/gradebook/class-rank-projection";
import {
  classRankCutoff,
  classRankQuery,
} from "@/lib/gradebook/class-rank-query";
import { reportProjection } from "@/lib/gradebook/projection";

export const dynamic = "force-dynamic";

const headers = { "cache-control": "private, no-store" };
const view = {
  streamId: gradebookHeads.streamId,
  cohort: gradebookHeads.rankCohort,
  student: gradebookHeads.rankStudentKey,
  consent: gradebookHeads.classRankConsentKey,
  fetchedAt: gradebookHeads.lastSuccessfulFetchAt,
  error: gradebookHeads.lastErrorCode,
};

function fresh(
  row: { fetchedAt: Date | null; error: string | null },
  now: Date,
) {
  return (
    row.fetchedAt !== null &&
    row.fetchedAt >= classRankCutoff(now) &&
    row.error === null
  );
}

function failure(error: string, status: number) {
  return NextResponse.json({ error }, { headers, status });
}

export async function GET() {
  const session = await currentSession();
  if (!session) return failure("unauthorized", 401);
  try {
    await ensureClassRankSchema();
    const now = new Date();
    const [row] = await databaseRead(() =>
      db
        .select({
          ...view,
          studentName: sql<
            string | null
          >`${gradebookHeads.currentState}->>'studentName'`,
        })
        .from(gradebookStreams)
        .innerJoin(
          gradebookHeads,
          eq(gradebookHeads.streamId, gradebookStreams.id),
        )
        .where(eq(gradebookStreams.userId, session.user.id)),
    );
    const eligible = Boolean(
      row?.cohort &&
        row.student &&
        row.studentName &&
        fresh(row, now) &&
        canRankSchoolReport(session.user, row.cohort, row.studentName),
    );
    const optedIn = Boolean(
      row?.student && row.consent === classRankConsentKey(row.student),
    );
    const status = optedIn ? (eligible ? "active" : "waiting") : "off";
    const ranks =
      status === "active"
        ? (
            await databaseRead(() =>
              db.execute<ClassRank>(classRankQuery(session.user.id, now)),
            )
          ).rows
        : [];
    return NextResponse.json(
      {
        status,
        eligible,
        ranks,
        freshDays: CLASS_RANK_FRESH_DAYS,
      } satisfies ClassRankResponse,
      { headers },
    );
  } catch {
    return failure("unavailable", 503);
  }
}

export async function POST(request: Request) {
  if (
    request.headers.get("origin") !==
    new URL(requiredEnv("BETTER_AUTH_URL")).origin
  ) {
    return failure("forbidden", 403);
  }
  const session = await currentSession();
  if (!session) return failure("unauthorized", 401);

  const body = await request.json().catch(() => null);
  if (typeof body?.enabled !== "boolean")
    return failure("invalid_request", 400);
  if (body.enabled && body.consentVersion !== CLASS_RANK_CONSENT_VERSION) {
    return failure("refresh_required", 400);
  }

  try {
    await ensureClassRankSchema();
    const accepted = await db.transaction(async (tx) => {
      const [row] = await tx
        .select({ ...view, state: gradebookHeads.currentState })
        .from(gradebookStreams)
        .innerJoin(
          gradebookHeads,
          eq(gradebookHeads.streamId, gradebookStreams.id),
        )
        .where(eq(gradebookStreams.userId, session.user.id))
        .for("update", { of: gradebookHeads });
      if (!body.enabled) {
        if (row)
          await tx
            .update(gradebookHeads)
            .set({ classRankConsentKey: null, classRankScores: null })
            .where(eq(gradebookHeads.streamId, row.streamId));
        return true;
      }
      if (
        !row?.cohort ||
        !row.student ||
        !row.state ||
        !fresh(row, new Date()) ||
        !canRankSchoolReport(session.user, row.cohort, row.state.studentName)
      ) {
        return false;
      }
      const scores = projectClassRankScores(reportProjection(row.state));
      if (scores.length === 0) return false;
      await tx
        .update(gradebookHeads)
        .set({
          classRankConsentKey: classRankConsentKey(row.student),
          classRankScores: scores,
        })
        .where(eq(gradebookHeads.streamId, row.streamId));
      return true;
    });
    return accepted
      ? NextResponse.json({ enabled: body.enabled }, { headers })
      : failure("report_required", 409);
  } catch {
    return failure("unavailable", 503);
  }
}
