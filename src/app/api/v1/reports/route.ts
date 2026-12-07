import { z } from "zod";
import { checkIngestAuth } from "@/lib/auth/ingest";
import { db, schema } from "@/lib/db";
import { resolveSite } from "@/lib/services/runs";
import { driveFileIdFromUrl } from "@/lib/services/drive";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

const reportSchema = z.object({
  site: z.string().min(1),
  title: z.string().min(1).max(300),
  docUrl: z.url().refine((u) => u.startsWith("https://"), "docUrl must be https"),
  reportDate: date,
  periodStart: date.optional(),
  periodEnd: date.optional(),
  clicks: z.number().int().nonnegative().optional(),
  impressions: z.number().int().nonnegative().optional(),
  ctr: z.number().min(0).max(1).optional(),
  position: z.number().nonnegative().optional(),
  summary: z.string().max(5000).optional(),
});

/** POST /api/v1/reports — the GSC automation registers each new report doc here (upsert by docUrl). */
export async function POST(request: Request) {
  const denied = await checkIngestAuth(request);
  if (denied) return denied;

  const parsed = reportSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: "Validation failed", issues: parsed.error.issues }, { status: 422 });
  }
  const { site: siteRef, ...data } = parsed.data;
  const site = await resolveSite(siteRef);
  if (!site) return Response.json({ error: `Unknown site "${siteRef}"` }, { status: 404 });

  const values = {
    ...data,
    siteId: site.id,
    driveFileId: driveFileIdFromUrl(data.docUrl),
    source: "webhook" as const,
    updatedAt: new Date(),
  };
  const [report] = await db()
    .insert(schema.reports)
    .values(values)
    .onConflictDoUpdate({ target: schema.reports.docUrl, set: values })
    .returning();

  return Response.json({ id: report.id, site: site.slug, reportDate: report.reportDate }, { status: 201 });
}
