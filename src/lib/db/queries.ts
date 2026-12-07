import { and, desc, eq, gte, inArray, sql, type SQL } from "drizzle-orm";
import { db, schema } from "./index";
import type { AutomationKind, RunStatus } from "./schema";

const { sites, automations, runs, reports, auditLog, agentSessions, agentMessages } = schema;

// ---------- Sites ----------

export async function listSites() {
  return db().select().from(sites).orderBy(sites.name);
}

export async function getSiteBySlug(slug: string) {
  const [row] = await db().select().from(sites).where(eq(sites.slug, slug)).limit(1);
  return row ?? null;
}

export async function getSiteById(id: number) {
  const [row] = await db().select().from(sites).where(eq(sites.id, id)).limit(1);
  return row ?? null;
}

// ---------- Automations ----------

export async function listAutomations(opts: { siteId?: number } = {}) {
  return db()
    .select({ automation: automations, site: sites })
    .from(automations)
    .innerJoin(sites, eq(automations.siteId, sites.id))
    .where(opts.siteId ? eq(automations.siteId, opts.siteId) : undefined)
    .orderBy(sites.name, automations.name);
}

export async function getAutomation(id: number) {
  const [row] = await db()
    .select({ automation: automations, site: sites })
    .from(automations)
    .innerJoin(sites, eq(automations.siteId, sites.id))
    .where(eq(automations.id, id))
    .limit(1);
  return row ?? null;
}

// ---------- Runs ----------

export async function listRuns(
  opts: { siteId?: number; automationId?: number; status?: RunStatus; kind?: AutomationKind; limit?: number } = {},
) {
  const where: SQL[] = [];
  if (opts.kind) where.push(eq(automations.kind, opts.kind));
  if (opts.siteId) where.push(eq(runs.siteId, opts.siteId));
  if (opts.automationId) where.push(eq(runs.automationId, opts.automationId));
  if (opts.status) where.push(eq(runs.status, opts.status));
  return db()
    .select({
      run: runs,
      automationName: automations.name,
      automationKind: automations.kind,
      siteName: sites.name,
      siteSlug: sites.slug,
    })
    .from(runs)
    .innerJoin(automations, eq(runs.automationId, automations.id))
    .innerJoin(sites, eq(runs.siteId, sites.id))
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(runs.createdAt), desc(runs.id))
    .limit(Math.min(opts.limit ?? 50, 500));
}

/** Posts and drafts produced by blog automations, newest first (from each run's metrics). */
export async function listBlogPosts(opts: { siteId?: number; limit?: number } = {}) {
  const rows = await listRuns({ siteId: opts.siteId, kind: "blog", limit: opts.limit ?? 30 });
  return rows.flatMap(({ run, automationName, siteName, siteSlug }) => {
    let m: Record<string, unknown> = {};
    try {
      m = JSON.parse(run.metrics);
    } catch {}
    const title = typeof m.postTitle === "string" ? m.postTitle : null;
    if (!title || run.status === "failed") return [];
    return [
      {
        run,
        automationName,
        siteName,
        siteSlug,
        title,
        route: typeof m.postRoute === "string" ? m.postRoute : null,
        category: typeof m.category === "string" ? m.category : null,
      },
    ];
  });
}

export async function getRun(id: number) {
  const [row] = await db()
    .select({ run: runs, automationName: automations.name, siteName: sites.name, siteSlug: sites.slug })
    .from(runs)
    .innerJoin(automations, eq(runs.automationId, automations.id))
    .innerJoin(sites, eq(runs.siteId, sites.id))
    .where(eq(runs.id, id))
    .limit(1);
  return row ?? null;
}

export type DailyRunBucket = { day: string; success: number; failed: number; other: number };

/** Run counts per UTC day for the last `days` days (oldest first), zero-filled. */
export async function runsByDay(days = 14, siteId?: number): Promise<DailyRunBucket[]> {
  const since = new Date();
  since.setUTCHours(0, 0, 0, 0);
  since.setUTCDate(since.getUTCDate() - (days - 1));

  const rows = await db()
    .select({
      day: sql<string>`strftime('%Y-%m-%d', ${runs.createdAt} / 1000, 'unixepoch')`,
      status: runs.status,
      n: sql<number>`count(*)`,
    })
    .from(runs)
    .where(and(gte(runs.createdAt, since), siteId ? eq(runs.siteId, siteId) : undefined))
    .groupBy(sql`1`, runs.status);

  const buckets = new Map<string, DailyRunBucket>();
  for (let i = 0; i < days; i++) {
    const d = new Date(since);
    d.setUTCDate(since.getUTCDate() + i);
    const key = d.toISOString().slice(0, 10);
    buckets.set(key, { day: key, success: 0, failed: 0, other: 0 });
  }
  for (const r of rows) {
    const b = buckets.get(r.day);
    if (!b) continue;
    if (r.status === "success") b.success += Number(r.n);
    else if (r.status === "failed") b.failed += Number(r.n);
    else b.other += Number(r.n);
  }
  return [...buckets.values()];
}

// ---------- Reports ----------

export async function listReports(opts: { siteId?: number; limit?: number } = {}) {
  return db()
    .select({ report: reports, siteName: sites.name, siteSlug: sites.slug })
    .from(reports)
    .innerJoin(sites, eq(reports.siteId, sites.id))
    .where(opts.siteId ? eq(reports.siteId, opts.siteId) : undefined)
    .orderBy(desc(reports.reportDate), desc(reports.id))
    .limit(Math.min(opts.limit ?? 100, 500));
}

export async function getReport(id: number) {
  const [row] = await db()
    .select({ report: reports, siteName: sites.name })
    .from(reports)
    .innerJoin(sites, eq(reports.siteId, sites.id))
    .where(eq(reports.id, id))
    .limit(1);
  return row ?? null;
}

/** Latest report per site, keyed by siteId. */
export async function latestReportBySite() {
  const rows = await db().select().from(reports).orderBy(desc(reports.reportDate), desc(reports.id));
  const map = new Map<number, (typeof rows)[number]>();
  for (const r of rows) if (!map.has(r.siteId)) map.set(r.siteId, r);
  return map;
}

/** Latest report with metrics per site (for KPI tiles). */
export async function latestMeasuredReportBySite() {
  const rows = await db()
    .select()
    .from(reports)
    .where(sql`${reports.clicks} is not null`)
    .orderBy(desc(reports.reportDate), desc(reports.id));
  const map = new Map<number, (typeof rows)[number]>();
  for (const r of rows) if (!map.has(r.siteId)) map.set(r.siteId, r);
  return map;
}

// ---------- Overview ----------

export async function getOverview() {
  const since7 = new Date(Date.now() - 7 * 864e5);
  const [siteRows, autoRows, recentRuns, latestReports, measured] = await Promise.all([
    listSites(),
    listAutomations(),
    db()
      .select({ status: runs.status, n: sql<number>`count(*)` })
      .from(runs)
      .where(gte(runs.createdAt, since7))
      .groupBy(runs.status),
    latestReportBySite(),
    latestMeasuredReportBySite(),
  ]);

  const runs7 = recentRuns.reduce((s, r) => s + Number(r.n), 0);
  const success7 = Number(recentRuns.find((r) => r.status === "success")?.n ?? 0);
  const failed7 = Number(recentRuns.find((r) => r.status === "failed")?.n ?? 0);
  const failing = autoRows.filter((a) => a.automation.lastStatus === "failed");
  const running = autoRows.filter((a) =>
    ["running", "queued"].includes(a.automation.lastStatus ?? ""),
  );
  const latestReportDate = [...latestReports.values()]
    .map((r) => r.reportDate)
    .sort()
    .at(-1);

  return {
    sites: siteRows,
    automations: autoRows,
    runs7,
    success7,
    failed7,
    successRate7: runs7 ? success7 / runs7 : null,
    failing,
    running,
    latestReports,
    measured,
    latestReportDate: latestReportDate ?? null,
  };
}

// ---------- Audit ----------

export async function listAudit(limit = 20) {
  return db().select().from(auditLog).orderBy(desc(auditLog.createdAt), desc(auditLog.id)).limit(limit);
}

export async function audit(actor: string, action: string, target = "", detail = "") {
  await db().insert(auditLog).values({ actor, action, target, detail: detail.slice(0, 2000) });
}

// ---------- Agent sessions ----------

export async function listAgentSessions(limit = 30) {
  return db().select().from(agentSessions).orderBy(desc(agentSessions.updatedAt)).limit(limit);
}

export async function getAgentSession(id: string) {
  const [session] = await db().select().from(agentSessions).where(eq(agentSessions.id, id)).limit(1);
  if (!session) return null;
  const messages = await db()
    .select()
    .from(agentMessages)
    .where(eq(agentMessages.sessionId, id))
    .orderBy(agentMessages.id);
  return { session, messages };
}

export async function automationsByIds(ids: number[]) {
  if (!ids.length) return [];
  return db().select().from(automations).where(inArray(automations.id, ids));
}
