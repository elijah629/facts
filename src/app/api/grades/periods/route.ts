import { z } from "zod";
import { currentSession } from "@/lib/auth/session";
import { savedGradePeriods, savedPeriodHistory } from "@/lib/gradebook/service";

const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  try {
    const session = await currentSession();
    if (!session)
      return Response.json({ error: "unauthorized" }, { status: 401, headers });

    const params = new URL(request.url).searchParams;
    const period = params.get("period");
    const revision = params.get("revision");
    const cursor = params.get("after");
    if (period || revision || cursor) {
      const parsed = z
        .object({
          period: z.uuid(),
          revision: z.uuid().optional(),
          after: z.coerce.number().int().min(-1).max(2147483647).optional(),
        })
        .safeParse({
          period,
          revision: revision ?? undefined,
          after: cursor ?? undefined,
        });
      if (!parsed.success)
        return Response.json(
          { error: "invalid_period_query" },
          { status: 400, headers },
        );
      const result = await savedPeriodHistory(
        session.user.id,
        parsed.data.period,
        parsed.data.revision,
        parsed.data.after,
      );
      return Response.json(result ?? { error: "not_found" }, {
        status: result ? 200 : 404,
        headers,
      });
    }
    const periods = await savedGradePeriods(session.user.id);
    return Response.json({ periods }, { headers });
  } catch {
    return Response.json(
      { error: "archive_unavailable" },
      { status: 503, headers },
    );
  }
}
