import { checkIngestAuth } from "@/lib/auth/ingest";
import { listRuns } from "@/lib/db/queries";
import { HttpError, recordRun, resolveSite, runInputSchema } from "@/lib/services/runs";
import { RUN_STATUSES, type RunStatus } from "@/lib/db/schema";

/**
 * POST /api/v1/runs — automations report their status here.
 * Send `runId` to update the same run as it progresses (queued → running → success/failed).
 */
export async function POST(request: Request) {
  const denied = await checkIngestAuth(request);
  if (denied) return denied;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Body must be JSON" }, { status: 400 });
  }
  const parsed = runInputSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Validation failed", issues: parsed.error.issues }, { status: 422 });
  }

  try {
    const { run, site, automation } = await recordRun(parsed.data);
    return Response.json(
      { id: run.id, runId: run.externalId, status: run.status, site: site.slug, automation: automation.key },
      { status: 201 },
    );
  } catch (err) {
    if (err instanceof HttpError) return Response.json({ error: err.message }, { status: err.status });
    console.error("[api/v1/runs]", err);
    return Response.json({ error: "Internal error" }, { status: 500 });
  }
}

/** GET /api/v1/runs?site=aeglobal&status=failed&limit=20 */
export async function GET(request: Request) {
  const denied = await checkIngestAuth(request);
  if (denied) return denied;
  const url = new URL(request.url);
  const siteRef = url.searchParams.get("site");
  const status = url.searchParams.get("status");
  const site = siteRef ? await resolveSite(siteRef) : null;
  if (siteRef && !site) return Response.json({ error: "Unknown site" }, { status: 404 });
  const rows = await listRuns({
    siteId: site?.id,
    status: RUN_STATUSES.includes(status as RunStatus) ? (status as RunStatus) : undefined,
    limit: Number(url.searchParams.get("limit") ?? 20) || 20,
  });
  return Response.json(
    rows.map(({ run, automationName, siteSlug }) => ({ ...run, log: undefined, automationName, site: siteSlug })),
  );
}
