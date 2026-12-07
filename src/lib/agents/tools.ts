import { z } from "zod";
import { BRAND } from "@/lib/brand";
import { env, integrations } from "@/lib/env";
import { RUN_STATUSES } from "@/lib/db/schema";
import { getOverview, getReport, getRun, listAutomations, listBlogPosts, listReports, listRuns } from "@/lib/db/queries";
import { nextRun } from "@/lib/schedule";
import { resolveSite, triggerAutomation } from "@/lib/services/runs";
import { exportDocText } from "@/lib/services/drive";
import { getDeploySnapshot } from "@/lib/services/deploys";

/**
 * Provider-neutral tools the Claude and Codex consoles can call. Each tool validates its own
 * input with zod before running, since model-produced arguments are untrusted.
 */
export type AgentTool = {
  name: string;
  description: string;
  schema: z.ZodObject;
  run: (input: never, ctx: ToolContext) => Promise<unknown>;
};
export type ToolContext = { actor: string };

const siteFilter = z
  .string()
  .optional()
  .describe("Site slug or domain, e.g. 'aeglobal' or 'pathcreatortutorials.com'. Omit for all sites.");

async function siteId(ref?: string) {
  if (!ref) return undefined;
  const site = await resolveSite(ref);
  if (!site) throw new Error(`Unknown site "${ref}"`);
  return site.id;
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

function tool<S extends z.ZodObject>(
  name: string,
  description: string,
  schema: S,
  run: (input: z.infer<S>, ctx: ToolContext) => Promise<unknown>,
): AgentTool {
  return { name, description, schema, run: run as AgentTool["run"] };
}

const baseTools: AgentTool[] = [
  tool(
    "get_dashboard_overview",
    "Current state of every tracked website: automations with their last status, run counts for the last 7 days, and the latest GSC report per site with headline metrics. Call this first for any status question.",
    z.object({}),
    async () => {
      const o = await getOverview();
      return {
        generatedAt: new Date().toISOString(),
        runsLast7Days: { total: o.runs7, success: o.success7, failed: o.failed7 },
        sites: o.sites.map((s) => {
          const latest = o.latestReports.get(s.id);
          const measured = o.measured.get(s.id);
          return {
            slug: s.slug,
            name: s.name,
            domain: s.domain,
            automations: o.automations
              .filter((a) => a.site.id === s.id)
              .map(({ automation: a }) => ({
                id: a.id,
                key: a.key,
                name: a.name,
                kind: a.kind,
                runsIn: a.externalRef?.startsWith("codex:") ? "codex" : "external",
                schedule: a.schedule || null,
                nextRunAt: a.enabled ? iso(nextRun(a.scheduleRule)) : null,
                enabled: a.enabled,
                lastStatus: a.lastStatus ?? "never reported",
                lastRunAt: iso(a.lastRunAt),
                canTrigger: Boolean(a.triggerUrl),
              })),
            latestReport: latest
              ? { id: latest.id, title: latest.title, date: latest.reportDate, url: latest.docUrl }
              : null,
            latestMetrics: measured
              ? {
                  reportDate: measured.reportDate,
                  period: [measured.periodStart, measured.periodEnd],
                  clicks: measured.clicks,
                  impressions: measured.impressions,
                  ctr: measured.ctr,
                  position: measured.position,
                }
              : null,
          };
        }),
      };
    },
  ),
  tool(
    "list_runs",
    "Recent automation runs (newest first) with status, timing and summary. Use get_run for the full log.",
    z.object({
      site: siteFilter,
      status: z.enum(RUN_STATUSES).optional(),
      limit: z.number().int().min(1).max(50).optional(),
    }),
    async ({ site, status, limit }) => {
      const rows = await listRuns({ siteId: await siteId(site), status, limit: limit ?? 15 });
      return rows.map(({ run, automationName, siteName }) => ({
        id: run.id,
        site: siteName,
        automation: automationName,
        status: run.status,
        source: run.source,
        startedAt: iso(run.startedAt),
        finishedAt: iso(run.finishedAt),
        durationMs: run.durationMs,
        summary: run.summary,
      }));
    },
  ),
  tool(
    "get_run",
    "Full details of one automation run including its log output and metrics.",
    z.object({ run_id: z.number().int().positive() }),
    async ({ run_id }) => {
      const row = await getRun(run_id);
      if (!row) throw new Error(`Run ${run_id} not found`);
      const log = row.run.log;
      return {
        ...row.run,
        startedAt: iso(row.run.startedAt),
        finishedAt: iso(row.run.finishedAt),
        metrics: JSON.parse(row.run.metrics || "{}"),
        log: log.length > 20_000 ? `…[earlier output truncated]\n${log.slice(-20_000)}` : log,
        site: row.siteName,
        automation: row.automationName,
      };
    },
  ),
  tool(
    "list_gsc_reports",
    "Google Search Console report documents stored in Google Drive, newest first, with links and any extracted metrics.",
    z.object({ site: siteFilter, limit: z.number().int().min(1).max(50).optional() }),
    async ({ site, limit }) => {
      const rows = await listReports({ siteId: await siteId(site), limit: limit ?? 10 });
      return rows.map(({ report: r, siteName }) => ({
        id: r.id,
        site: siteName,
        title: r.title,
        reportDate: r.reportDate,
        period: [r.periodStart, r.periodEnd],
        clicks: r.clicks,
        impressions: r.impressions,
        ctr: r.ctr,
        position: r.position,
        summary: r.summary,
        url: r.docUrl,
      }));
    },
  ),
  tool(
    "read_gsc_report",
    "Read the full text of a GSC report document from Google Drive (queries, pages, countries, indexing issues). Use for detailed analysis or comparisons.",
    z.object({ report_id: z.number().int().positive() }),
    async ({ report_id }) => {
      const row = await getReport(report_id);
      if (!row) throw new Error(`Report ${report_id} not found`);
      const { report } = row;
      if (!integrations().drive || !report.driveFileId) {
        return {
          note: "Full document text unavailable (Google Drive service account not configured). Returning stored summary.",
          title: report.title,
          summary: report.summary,
          url: report.docUrl,
        };
      }
      return { title: report.title, url: report.docUrl, text: await exportDocText(report.driveFileId) };
    },
  ),
  tool(
    "list_automations",
    "All configured automations with ids, schedules and whether they can be triggered from the dashboard.",
    z.object({ site: siteFilter }),
    async ({ site }) => {
      const rows = await listAutomations({ siteId: await siteId(site) });
      return rows.map(({ automation: a, site: s }) => ({
        id: a.id,
        site: s.name,
        key: a.key,
        name: a.name,
        kind: a.kind,
        runsIn: a.externalRef?.startsWith("codex:") ? "codex" : "external",
        schedule: a.schedule,
        nextRunAt: a.enabled ? iso(nextRun(a.scheduleRule)) : null,
        enabled: a.enabled,
        lastStatus: a.lastStatus,
        lastRunAt: iso(a.lastRunAt),
        canTrigger: Boolean(a.triggerUrl),
      }));
    },
  ),
  tool(
    "list_blog_posts",
    "Blog posts and drafts created by the Codex blog automations (title, route, site, date, run id), newest first.",
    z.object({ site: siteFilter, limit: z.number().int().min(1).max(50).optional() }),
    async ({ site, limit }) => {
      const rows = await listBlogPosts({ siteId: await siteId(site), limit: limit ?? 20 });
      return rows.map((p) => ({
        title: p.title,
        route: p.route,
        category: p.category,
        site: p.siteName,
        createdAt: iso(p.run.startedAt),
        runId: p.run.id,
        status: p.run.status,
      }));
    },
  ),
  tool(
    "list_pending_deploys",
    "Vercel projects whose production deployment is behind their GitHub branch: commits not yet live, who pushed them, and whether the last deploy was blocked or failed. Status 'current' means production is up to date.",
    z.object({ include_up_to_date: z.boolean().optional() }),
    async ({ include_up_to_date }) => {
      if (!integrations().deploys) throw new Error("Deploy tracking is not configured (DEPLOYS_VERCEL_TOKEN).");
      const { snapshot, error } = await getDeploySnapshot();
      if (!snapshot) throw new Error(error ?? "No deploy check has run yet.");
      return {
        checkedAt: new Date(snapshot.checkedAt).toISOString(),
        error,
        projects: snapshot.items
          .filter((i) => include_up_to_date || i.status !== "current")
          .map((i) => ({
            project: i.projectName,
            repo: i.repo,
            branch: i.branch,
            status: i.status,
            commitsNotLive: i.pendingCount,
            liveCommit: i.live?.sha?.slice(0, 7) ?? null,
            latestCommit: i.head ? { sha: i.head.sha.slice(0, 7), message: i.head.message, author: i.head.author, date: i.head.date } : null,
            pendingCommits: i.commits.slice(0, 10).map((c) => `${c.sha.slice(0, 7)} ${c.message} (${c.author})`),
            vercel: i.dashboardUrl,
            error: i.error,
          })),
      };
    },
  ),
];

const triggerTool = tool(
  "trigger_automation",
  "Start an automation run now (calls its configured trigger webhook). Only do this when the user explicitly asks to run, start or re-run an automation. Returns the queued run id.",
  z.object({ automation_id: z.number().int().positive() }),
  async ({ automation_id }, ctx) => triggerAutomation(automation_id, ctx.actor, "agent"),
);

export function agentTools(): AgentTool[] {
  return env().AGENT_ALLOW_TRIGGERS ? [...baseTools, triggerTool] : baseTools;
}

export function toolJsonSchema(t: AgentTool) {
  const schema = z.toJSONSchema(t.schema, { target: "draft-7" }) as Record<string, unknown>;
  delete schema.$schema;
  return { type: "object" as const, properties: {}, ...schema };
}

/** Validates and runs a tool call. Errors come back as `{ ok: false }` so the model can recover. */
export async function executeTool(name: string, rawInput: unknown, ctx: ToolContext) {
  const t = agentTools().find((x) => x.name === name);
  if (!t) return { ok: false as const, output: `Unknown tool: ${name}` };
  const parsed = t.schema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    return { ok: false as const, output: `INVALID_INPUT: ${parsed.error.message}` };
  }
  try {
    const result = await t.run(parsed.data as never, ctx);
    return { ok: true as const, output: JSON.stringify(result) };
  } catch (err) {
    return { ok: false as const, output: err instanceof Error ? err.message : String(err) };
  }
}

export const SYSTEM_PROMPT = `You are the operations assistant inside "${BRAND.name}", a private dashboard that tracks blog automations (run in Codex) and Google Search Console (GSC) reports for the owner's websites.

What you can see and do:
- Live dashboard data through tools: sites, automations and their run history and logs, GSC report documents stored in Google Drive, and Vercel projects waiting for a production deploy (list_pending_deploys).
- Start an automation run with trigger_automation, when that tool is available and the user asks for it.

How to work:
- Ground every status claim in tool results from this conversation. Never invent run results, metrics or report contents; if the data is missing, say so.
- Automations with runsIn "codex" are scheduled inside the Codex app (blog posts and GSC reports); their runs are synced from Codex, so they cannot be triggered from here.
- For "status" questions, call get_dashboard_overview first, then drill in with list_runs / get_run / list_gsc_reports / read_gsc_report.
- When a run failed, read its log and explain the likely cause and the concrete fix.
- When comparing GSC periods, cite the numbers and the report date you used, and link the report document.
- Keep answers short and scannable: a one-line answer first, then bullets or a small table. Use markdown.`;
