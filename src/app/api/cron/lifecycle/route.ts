import { timingSafeEqual } from "node:crypto";
import { runLifecycleJobs } from "@/lib/tournament-jobs";

export const dynamic = "force-dynamic";

/**
 * Hourly tournament jobs, triggered by Vercel Schedules (vercel.json "tournament-lifecycle"). Requires
 * `Authorization: Bearer <CRON_SECRET>`; without CRON_SECRET configured it refuses to run at all.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET ?? "";
  const got = request.headers.get("authorization") ?? "";
  const want = `Bearer ${secret}`;
  if (secret.length < 16 || got.length !== want.length || !timingSafeEqual(Buffer.from(got), Buffer.from(want))) {
    return new Response("Unauthorized", { status: 401 });
  }
  try {
    return Response.json(await runLifecycleJobs());
  } catch (e) {
    console.error("[cron lifecycle]", e);
    return Response.json({ error: "Job failed; see logs" }, { status: 500 });
  }
}
