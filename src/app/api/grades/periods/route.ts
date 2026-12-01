import { currentSession } from "@/lib/auth/session";
import { savedGradePeriods } from "@/lib/gradebook/service";

const headers = { "Cache-Control": "private, no-store" };

export async function GET() {
  try {
    const session = await currentSession();
    if (!session)
      return Response.json({ error: "unauthorized" }, { status: 401, headers });

    const periods = await savedGradePeriods(session.user.id);
    return Response.json({ periods }, { headers });
  } catch {
    return Response.json(
      { error: "archive_unavailable" },
      { status: 503, headers },
    );
  }
}
