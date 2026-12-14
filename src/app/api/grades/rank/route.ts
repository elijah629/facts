import { NextResponse } from "next/server";
import { currentSession } from "@/lib/auth/session";
import { db } from "@/lib/db/client";
import { databaseRead } from "@/lib/db/read";
import { type SchoolRank, schoolRankQuery } from "@/lib/gradebook/school-rank";

export const dynamic = "force-dynamic";

export async function GET() {
  const headers = { "cache-control": "private, no-store" };
  const session = await currentSession();
  if (!session)
    return NextResponse.json(
      { error: "unauthorized" },
      { status: 401, headers },
    );
  try {
    const now = new Date();
    const [school, grade] = await Promise.all([
      databaseRead(() =>
        db.execute<SchoolRank>(schoolRankQuery(session.user.id, now, "school")),
      ),
      databaseRead(() =>
        db.execute<SchoolRank>(schoolRankQuery(session.user.id, now, "grade")),
      ),
    ]);
    return NextResponse.json(
      { standing: school.rows[0] ?? null, gradeStanding: grade.rows[0] ?? null },
      { headers },
    );
  } catch {
    console.warn("School standing query failed");
    return NextResponse.json(
      { error: "unavailable" },
      { status: 503, headers },
    );
  }
}
