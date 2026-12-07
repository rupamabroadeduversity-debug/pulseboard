import { checkIngestAuth } from "@/lib/auth/ingest";
import { getOverview } from "@/lib/db/queries";

/** GET /api/v1/status — machine-readable summary for scripts, Slack bots, uptime checks. */
export async function GET(request: Request) {
  const denied = await checkIngestAuth(request);
  if (denied) return denied;
  const o = await getOverview();
  return Response.json({
    generatedAt: new Date().toISOString(),
    runsLast7Days: { total: o.runs7, success: o.success7, failed: o.failed7 },
    sites: o.sites.map((s) => ({
      slug: s.slug,
      name: s.name,
      domain: s.domain,
      automations: o.automations
        .filter((a) => a.site.id === s.id)
        .map(({ automation: a }) => ({ key: a.key, status: a.lastStatus, lastRunAt: a.lastRunAt })),
      latestReport: o.latestReports.get(s.id)
        ? {
            date: o.latestReports.get(s.id)!.reportDate,
            url: o.latestReports.get(s.id)!.docUrl,
          }
        : null,
    })),
  });
}
