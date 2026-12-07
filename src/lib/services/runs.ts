import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/db";
import { RUN_SOURCES, RUN_STATUSES, type RunStatus } from "@/lib/db/schema";
import { audit } from "@/lib/db/queries";

const { sites, automations, runs } = schema;

const TERMINAL: RunStatus[] = ["success", "warning", "failed", "cancelled"];

export const runInputSchema = z.object({
  /** Site slug (e.g. "aeglobal") or domain (e.g. "aeglobal.study"). */
  site: z.string().min(1).max(200),
  /** Automation key (e.g. "weekly-blog"). Unknown keys are created automatically. */
  automation: z.string().min(1).max(100),
  automationName: z.string().max(200).optional(),
  kind: z.enum(schema.AUTOMATION_KINDS).optional(),
  status: z.enum(RUN_STATUSES),
  /** Idempotency key: post again with the same id to update a run (running -> success). */
  runId: z.string().max(200).optional(),
  startedAt: z.coerce.date().optional(),
  finishedAt: z.coerce.date().optional(),
  summary: z.string().max(5000).optional(),
  log: z.string().max(200_000).optional(),
  metrics: z.record(z.string(), z.union([z.number(), z.string(), z.boolean(), z.null()])).optional(),
  source: z.enum(RUN_SOURCES).optional(),
});
export type RunInput = z.infer<typeof runInputSchema>;

export function slugify(input: string) {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

export async function resolveSite(ref: string) {
  const r = ref.trim().toLowerCase();
  const [bySlug] = await db().select().from(sites).where(eq(sites.slug, r)).limit(1);
  if (bySlug) return bySlug;
  const [byDomain] = await db().select().from(sites).where(eq(sites.domain, r)).limit(1);
  return byDomain ?? null;
}

/** Create or update a run, keeping the automation's last-known status in sync. */
export async function recordRun(input: RunInput) {
  const site = await resolveSite(input.site);
  if (!site) throw new HttpError(404, `Unknown site "${input.site}"`);

  const key = slugify(input.automation);
  let [automation] = await db()
    .select()
    .from(automations)
    .where(and(eq(automations.siteId, site.id), eq(automations.key, key)))
    .limit(1);
  if (!automation) {
    [automation] = await db()
      .insert(automations)
      .values({
        siteId: site.id,
        key,
        name: input.automationName ?? input.automation,
        kind: input.kind ?? (key.includes("gsc") ? "gsc" : "seo"),
      })
      .returning();
  }

  const now = new Date();
  const isTerminal = TERMINAL.includes(input.status);
  const existing = input.runId
    ? (await db().select().from(runs).where(eq(runs.externalId, input.runId)).limit(1))[0]
    : undefined;
  if (existing && existing.automationId !== automation.id) {
    throw new HttpError(409, "runId already belongs to a different automation");
  }

  const startedAt = input.startedAt ?? existing?.startedAt ?? (input.status === "queued" ? null : now);
  const finishedAt = input.finishedAt ?? (isTerminal ? now : null);
  const durationMs = startedAt && finishedAt ? Math.max(0, finishedAt.getTime() - startedAt.getTime()) : null;

  const values = {
    status: input.status,
    startedAt,
    finishedAt,
    durationMs,
    summary: input.summary ?? existing?.summary ?? "",
    log: input.log !== undefined ? input.log : (existing?.log ?? ""),
    metrics: input.metrics ? JSON.stringify(input.metrics) : (existing?.metrics ?? "{}"),
    updatedAt: now,
  };

  const [run] = existing
    ? await db().update(runs).set(values).where(eq(runs.id, existing.id)).returning()
    : await db()
        .insert(runs)
        .values({
          ...values,
          automationId: automation.id,
          siteId: site.id,
          externalId: input.runId ?? null,
          source: input.source ?? "webhook",
        })
        .returning();

  await refreshAutomationStatus(automation.id);

  return { run, site, automation };
}

/** Sets an automation's last status/time from its most recent run (by start time, then creation). */
export async function refreshAutomationStatus(automationId: number) {
  const [latest] = await db()
    .select({ status: runs.status, startedAt: runs.startedAt, createdAt: runs.createdAt })
    .from(runs)
    .where(eq(runs.automationId, automationId))
    .orderBy(desc(sql`coalesce(${runs.startedAt}, ${runs.createdAt})`), desc(runs.id))
    .limit(1);
  await db()
    .update(automations)
    .set({
      lastStatus: latest?.status ?? null,
      lastRunAt: latest ? (latest.startedAt ?? latest.createdAt) : null,
      updatedAt: new Date(),
    })
    .where(eq(automations.id, automationId));
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

// ---------- Triggering automations ----------

const TRIGGER_ENV_RE = /^TRIGGER_[A-Z0-9_]{1,60}$/;

export function validateTriggerAuthEnv(name: string) {
  return name === "" || TRIGGER_ENV_RE.test(name);
}

/**
 * Calls an automation's trigger URL (webhook, GitHub workflow_dispatch, n8n, Make, …).
 * A queued run is recorded first; its id is sent as `{{run_id}}` so the automation can report back.
 */
export async function triggerAutomation(automationId: number, actor: string, source: "manual" | "agent") {
  const [row] = await db()
    .select({ automation: automations, site: sites })
    .from(automations)
    .innerJoin(sites, eq(automations.siteId, sites.id))
    .where(eq(automations.id, automationId))
    .limit(1);
  if (!row) throw new HttpError(404, "Automation not found");
  const { automation, site } = row;
  if (!automation.enabled) throw new HttpError(409, `"${automation.name}" is disabled`);
  if (!automation.triggerUrl) {
    throw new HttpError(409, `"${automation.name}" has no trigger URL configured (Settings → Automations)`);
  }

  const runId = `scc_${crypto.randomUUID()}`;
  const { run } = await recordRun({
    site: site.slug,
    automation: automation.key,
    status: "queued",
    runId,
    source,
    summary: `Triggered from dashboard by ${actor}`,
  });

  const vars: Record<string, string> = {
    run_id: runId,
    site: site.slug,
    domain: site.domain,
    automation: automation.key,
  };
  const fill = (s: string) => s.replace(/\{\{(\w+)\}\}/g, (_, k: string) => vars[k] ?? "");
  const body = automation.triggerBody.trim()
    ? fill(automation.triggerBody)
    : JSON.stringify({ runId, site: site.slug, domain: site.domain, automation: automation.key });

  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json",
    "user-agent": "pulseboard",
  };
  if (automation.triggerAuthEnv) {
    if (!TRIGGER_ENV_RE.test(automation.triggerAuthEnv)) throw new HttpError(400, "Invalid trigger auth env name");
    const token = process.env[automation.triggerAuthEnv];
    if (!token) throw new HttpError(500, `Env var ${automation.triggerAuthEnv} is not set on the server`);
    headers.authorization = `Bearer ${token}`;
  }

  let ok = false;
  let detail = "";
  try {
    const res = await fetch(automation.triggerUrl, {
      method: automation.triggerMethod || "POST",
      headers,
      body: automation.triggerMethod === "GET" ? undefined : body,
      signal: AbortSignal.timeout(20_000),
      redirect: "manual",
    });
    ok = res.ok;
    detail = `HTTP ${res.status} ${res.statusText}`;
    if (!ok) detail += `\n${(await res.text()).slice(0, 2000)}`;
  } catch (err) {
    detail = err instanceof Error ? err.message : String(err);
  }

  if (!ok) {
    await recordRun({
      site: site.slug,
      automation: automation.key,
      status: "failed",
      runId,
      summary: "Trigger request failed",
      log: detail,
    });
  }
  await audit(actor, ok ? "automation.trigger" : "automation.trigger_failed", `${site.slug}/${automation.key}`, detail);

  return { ok, runId, runDbId: run.id, detail, automation: automation.name, site: site.name };
}
