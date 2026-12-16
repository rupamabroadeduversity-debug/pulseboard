"use server";

import { eq } from "drizzle-orm";
import { refresh } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createSession, destroySession, requireSession } from "@/lib/auth/session";
import { safeEqual } from "@/lib/auth/token";
import { db, schema } from "@/lib/db";
import { AUTOMATION_KINDS } from "@/lib/db/schema";
import { audit } from "@/lib/db/queries";
import { env } from "@/lib/env";
import { describeRule, parseRule } from "@/lib/schedule";
import { HttpError, slugify, triggerAutomation, validateTriggerAuthEnv } from "@/lib/services/runs";
import { driveFileIdFromUrl, syncDriveReports } from "@/lib/services/drive";
import { codexIsLocal, lastCodexPush, syncCodex as syncCodexService } from "@/lib/services/codex";
import { deleteState, rateLimit } from "@/lib/services/state";
import { deployManyToProduction, deployToProduction, needsDeploy, refreshDeploys } from "@/lib/services/deploys";
import { timeAgo } from "@/lib/format";

/** `tone: "warning"` marks a partial success (e.g. some projects deployed, some failed). */
export type ActionState = { ok?: boolean; error?: string; message?: string; tone?: "warning" };

const fail = (error: string): ActionState => ({ ok: false, error });
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

// ---------- Auth ----------

export async function login(_: ActionState | null, fd: FormData): Promise<ActionState> {
  const e = env();
  if (!e.DASHBOARD_PASSWORD || !e.SESSION_SECRET) {
    return fail("Server is not configured: set DASHBOARD_PASSWORD and SESSION_SECRET.");
  }
  const h = await headers();
  const ip = (h.get("x-real-ip") ?? h.get("x-forwarded-for")?.split(",")[0])?.trim() || "local";
  // 10 attempts per 15 minutes per IP, stored in the database so it holds on serverless hosts.
  const wait = await rateLimit(`login:${ip}`, 10, 15 * 60_000);
  if (wait !== null) return fail(`Too many attempts. Try again in ${Math.ceil(wait / 60000)} min.`);

  if (!(await safeEqual(str(fd, "password"), e.DASHBOARD_PASSWORD))) {
    await audit("anonymous", "auth.login_failed", "", ip);
    return fail("Incorrect password.");
  }
  await deleteState(`rl:login:${ip}`);
  await createSession("admin");
  await audit("admin", "auth.login", "", ip);

  const nextPath = str(fd, "next");
  redirect(nextPath.startsWith("/") && !nextPath.startsWith("//") ? nextPath : "/");
}

export async function logout() {
  await destroySession();
  redirect("/login");
}

// ---------- Sites ----------

const siteSchema = z.object({
  id: z.coerce.number().int().positive().optional(),
  name: z.string().min(1, "Name is required").max(120),
  slug: z.string().max(80).optional(),
  domain: z
    .string()
    .max(200)
    .transform((d) => d.replace(/^https?:\/\//, "").replace(/\/.*$/, "").toLowerCase()),
  gscProperty: z.string().max(200),
  driveFolderId: z
    .string()
    .max(300)
    .transform((v) => v.match(/folders\/([a-zA-Z0-9_-]+)/)?.[1] ?? v),
  repoPath: z.string().max(500),
  notes: z.string().max(5000),
});

export async function saveSite(_: ActionState | null, fd: FormData): Promise<ActionState> {
  const { sub } = await requireSession();
  const parsed = siteSchema.safeParse({
    id: str(fd, "id") || undefined,
    name: str(fd, "name"),
    slug: str(fd, "slug") || undefined,
    domain: str(fd, "domain"),
    gscProperty: str(fd, "gscProperty"),
    driveFolderId: str(fd, "driveFolderId"),
    repoPath: str(fd, "repoPath"),
    notes: str(fd, "notes"),
  });
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  const { id, ...data } = parsed.data;
  const slug = slugify(data.slug || data.name);
  if (!slug) return fail("Slug is invalid.");

  try {
    if (id) {
      await db()
        .update(schema.sites)
        .set({ ...data, slug, updatedAt: new Date() })
        .where(eq(schema.sites.id, id));
    } else {
      await db().insert(schema.sites).values({ ...data, slug });
    }
  } catch {
    return fail(`A site with slug "${slug}" already exists.`);
  }
  await audit(sub, id ? "site.update" : "site.create", slug);
  refresh();
  return { ok: true, message: id ? "Site updated" : "Site added" };
}

export async function deleteSite(id: number) {
  const { sub } = await requireSession();
  const [row] = await db().delete(schema.sites).where(eq(schema.sites.id, id)).returning();
  if (row) await audit(sub, "site.delete", row.slug);
  refresh();
}

// ---------- Automations ----------

const automationSchema = z.object({
  id: z.coerce.number().int().positive().optional(),
  siteId: z.coerce.number().int().positive("Pick a site"),
  name: z.string().min(1, "Name is required").max(120),
  key: z.string().max(80).optional(),
  kind: z.enum(AUTOMATION_KINDS),
  description: z.string().max(2000),
  schedule: z.string().max(120),
  triggerUrl: z
    .string()
    .max(2000)
    .refine((u) => u === "" || /^https?:\/\//.test(u), "Trigger URL must start with http(s)://"),
  triggerMethod: z.enum(["POST", "GET", "PUT"]),
  triggerBody: z
    .string()
    .max(10_000)
    .refine((b) => {
      if (!b) return true;
      try {
        JSON.parse(b.replace(/\{\{\w+\}\}/g, "x"));
        return true;
      } catch {
        return false;
      }
    }, "Trigger body must be valid JSON"),
  triggerAuthEnv: z
    .string()
    .max(64)
    .refine(validateTriggerAuthEnv, "Token env var must look like TRIGGER_GITHUB_TOKEN"),
  enabled: z.boolean(),
});

export async function saveAutomation(_: ActionState | null, fd: FormData): Promise<ActionState> {
  const { sub } = await requireSession();
  const parsed = automationSchema.safeParse({
    id: str(fd, "id") || undefined,
    siteId: str(fd, "siteId"),
    name: str(fd, "name"),
    key: str(fd, "key") || undefined,
    kind: str(fd, "kind") || "seo",
    description: str(fd, "description"),
    schedule: str(fd, "schedule"),
    triggerUrl: str(fd, "triggerUrl"),
    triggerMethod: str(fd, "triggerMethod") || "POST",
    triggerBody: str(fd, "triggerBody"),
    triggerAuthEnv: str(fd, "triggerAuthEnv"),
    enabled: fd.get("enabled") === "on",
  });
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  const { id, ...rest } = parsed.data;
  const key = slugify(rest.key || rest.name);
  // An iCalendar rule (e.g. FREQ=WEEKLY;BYDAY=MO;BYHOUR=9) enables next-run and missed-run tracking.
  const isRule = /^(RRULE:)?FREQ=/i.test(rest.schedule) && parseRule(rest.schedule) !== null;
  const data = {
    ...rest,
    schedule: isRule ? describeRule(rest.schedule) : rest.schedule,
    scheduleRule: isRule ? rest.schedule : "",
  };

  try {
    if (id) {
      await db()
        .update(schema.automations)
        .set({ ...data, key, updatedAt: new Date() })
        .where(eq(schema.automations.id, id));
    } else {
      await db().insert(schema.automations).values({ ...data, key });
    }
  } catch {
    return fail(`This site already has an automation with key "${key}".`);
  }
  await audit(sub, id ? "automation.update" : "automation.create", key);
  refresh();
  return { ok: true, message: id ? "Automation updated" : "Automation added" };
}

export async function deleteAutomation(id: number) {
  const { sub } = await requireSession();
  const [row] = await db().delete(schema.automations).where(eq(schema.automations.id, id)).returning();
  if (row) await audit(sub, "automation.delete", row.key);
  refresh();
}

export async function runAutomationNow(id: number): Promise<ActionState> {
  const { sub } = await requireSession();
  try {
    const res = await triggerAutomation(id, sub, "manual");
    refresh();
    return res.ok
      ? { ok: true, message: `Triggered ${res.automation} (${res.site})` }
      : fail(`Trigger failed: ${res.detail.split("\n")[0]}`);
  } catch (err) {
    return fail(err instanceof HttpError || err instanceof Error ? err.message : "Trigger failed");
  }
}

// ---------- Reports ----------

const reportSchema = z.object({
  siteId: z.coerce.number().int().positive("Pick a site"),
  title: z.string().min(1, "Title is required").max(300),
  docUrl: z.url("Enter a valid document link").refine((u) => u.startsWith("https://"), "Link must be https"),
  reportDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a report date"),
  periodStart: z.string().optional(),
  periodEnd: z.string().optional(),
  clicks: z.coerce.number().int().nonnegative().optional(),
  impressions: z.coerce.number().int().nonnegative().optional(),
  ctrPct: z.coerce.number().min(0).max(100).optional(),
  position: z.coerce.number().nonnegative().optional(),
  summary: z.string().max(5000),
});

export async function saveReport(_: ActionState | null, fd: FormData): Promise<ActionState> {
  const { sub } = await requireSession();
  const opt = (k: string) => str(fd, k) || undefined;
  const parsed = reportSchema.safeParse({
    siteId: str(fd, "siteId"),
    title: str(fd, "title"),
    docUrl: str(fd, "docUrl"),
    reportDate: str(fd, "reportDate"),
    periodStart: opt("periodStart"),
    periodEnd: opt("periodEnd"),
    clicks: opt("clicks"),
    impressions: opt("impressions"),
    ctrPct: opt("ctrPct"),
    position: opt("position"),
    summary: str(fd, "summary"),
  });
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  const { ctrPct, ...data } = parsed.data;

  try {
    await db()
      .insert(schema.reports)
      .values({
        ...data,
        ctr: ctrPct !== undefined ? ctrPct / 100 : null,
        driveFileId: driveFileIdFromUrl(data.docUrl),
        source: "manual",
      });
  } catch {
    return fail("This document link is already registered.");
  }
  await audit(sub, "report.create", data.title);
  refresh();
  return { ok: true, message: "Report added" };
}

export async function deleteReport(id: number) {
  const { sub } = await requireSession();
  const [row] = await db().delete(schema.reports).where(eq(schema.reports.id, id)).returning();
  if (row) await audit(sub, "report.delete", row.title);
  refresh();
}

export async function syncDrive(): Promise<ActionState> {
  const { sub } = await requireSession();
  try {
    const r = await syncDriveReports(sub);
    refresh();
    const extra = r.errors.length ? ` · ${r.errors.length} metric extraction errors` : "";
    const filled = r.filled ? ` · numbers filled in for ${r.filled} existing report${r.filled === 1 ? "" : "s"}` : "";
    return { ok: true, message: `Imported ${r.imported} new report${r.imported === 1 ? "" : "s"}${filled}${extra}` };
  } catch (err) {
    return fail(err instanceof Error ? err.message : "Drive sync failed");
  }
}

export async function syncCodex(): Promise<ActionState> {
  const { sub } = await requireSession();
  try {
    if (!codexIsLocal()) {
      // Hosted dashboard: the Codex agent on the PC pushes data; report when it last did.
      refresh();
      const last = await lastCodexPush();
      if (!last) return fail("No Codex data yet. Start the Codex agent on the PC that runs Codex (see README → Codex agent).");
      const ago = timeAgo(new Date(last.at));
      // The agent pushes every 5 minutes; much older means the PC is off or the agent stopped.
      return Date.now() - last.at > 15 * 60_000
        ? { ok: true, tone: "warning", message: `Last update from ${last.source} was ${ago}. Check that the PC is on and the Codex agent is running.` }
        : { ok: true, message: `Showing the latest data from ${last.source} (updated ${ago}). The agent pushes every 5 minutes.` };
    }
    const r = await syncCodexService(sub);
    refresh();
    if (!r.automations) return fail("No Codex automations found. Set CODEX_HOME if Codex stores data elsewhere.");
    const unmatched = r.unmatched.length ? ` · not matched to a site: ${r.unmatched.join(", ")}` : "";
    return {
      ok: true,
      message: `${r.automations} Codex automations · ${r.runsNew} new run${r.runsNew === 1 ? "" : "s"} (${r.runsSeen} total)${r.reportsNew ? ` · ${r.reportsNew} new GSC report${r.reportsNew === 1 ? "" : "s"}` : ""}${unmatched}`,
    };
  } catch (err) {
    return fail(err instanceof Error ? err.message : "Codex sync failed");
  }
}

// ---------- Deploys ----------

export async function checkDeploys(): Promise<ActionState> {
  await requireSession();
  try {
    const snap = await refreshDeploys();
    refresh();
    const todo = snap.items.filter(needsDeploy).length;
    const failed = snap.items.filter((i) => i.status === "unknown").length;
    return {
      ok: true,
      message: `${snap.items.length} project${snap.items.length === 1 ? "" : "s"} checked · ${todo ? `${todo} waiting for a production deploy` : "all up to date"}${failed ? ` · ${failed} couldn't be checked` : ""}`,
    };
  } catch (err) {
    return fail(err instanceof Error ? err.message : "Deploy check failed");
  }
}

export async function deployProject(projectId: string): Promise<ActionState> {
  const { sub } = await requireSession();
  if (typeof projectId !== "string" || !/^[\w-]{1,100}$/.test(projectId)) return fail("Invalid project.");
  // One deploy per project per minute, so a double click can't start two builds.
  const wait = await rateLimit(`deploy:${projectId}`, 1, 60_000);
  if (wait !== null) return fail(`A deploy was just started for this project. Try again in ${Math.ceil(wait / 1000)} s.`);
  try {
    const r = await deployToProduction(projectId, sub);
    refresh();
    return { ok: true, message: `Deploying ${r.projectName} (${r.sha.slice(0, 7)}) to production.` };
  } catch (err) {
    return fail(err instanceof Error ? err.message : "Deploy failed");
  }
}

/** Deploys every pending project ("pending") or every project ("all") to production, one after another. */
export async function deployProjects(scope: "pending" | "all"): Promise<ActionState> {
  const { sub } = await requireSession();
  if (scope !== "pending" && scope !== "all") return fail("Invalid scope.");
  const wait = await rateLimit("deploy:bulk", 1, 60_000);
  if (wait !== null) return fail(`A bulk deploy was just started. Try again in ${Math.ceil(wait / 1000)} s.`);
  try {
    // Projects deployed in the last minute are skipped, like the single Deploy button.
    const r = await deployManyToProduction(scope, sub, async (id) => (await rateLimit(`deploy:${id}`, 1, 60_000)) !== null);
    refresh();
    if (!r.total) return { ok: true, message: scope === "pending" ? "Nothing is waiting for a deploy." : "No projects can be deployed." };
    const parts = [`Deploying ${r.started.length} of ${r.total} project${r.total === 1 ? "" : "s"}${r.started.length ? `: ${r.started.map((x) => x.projectName).join(", ")}` : ""}.`];
    if (r.skipped.length) parts.push(`Skipped (deployed in the last minute): ${r.skipped.join(", ")}.`);
    if (r.failed.length) parts.push(`Failed: ${r.failed.map((f) => `${f.projectName} (${f.error})`).join("; ")}.`);
    const msg = parts.join(" ");
    if (!r.started.length) return r.failed.length ? fail(msg) : { ok: true, tone: "warning", message: msg };
    return r.failed.length || r.skipped.length ? { ok: true, tone: "warning", message: msg } : { ok: true, message: msg };
  } catch (err) {
    return fail(err instanceof Error ? err.message : "Deploy failed");
  }
}

