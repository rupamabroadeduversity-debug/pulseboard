import { existsSync } from "node:fs";
import path from "node:path";
import { and, desc, eq, gte, inArray, isNull, like, or } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { audit } from "@/lib/db/queries";
import { codexHome } from "@/lib/env";
import { describeRule } from "@/lib/schedule";
import type { CodexSnapshot } from "@/lib/codex/snapshot";
import { getState, setState } from "./state";
import { driveFileIdFromUrl, fillReportMetrics } from "./drive";
import { refreshAutomationStatus, slugify } from "./runs";

/**
 * Applies a Codex snapshot (automations + runs) to the dashboard database. The snapshot is read from
 * ~/.codex directly when the dashboard runs on the Codex machine, or pushed by the Codex agent
 * (scripts/codex-agent.ts) to POST /api/v1/codex when the dashboard is hosted elsewhere.
 */

export type CodexSyncResult = {
  automations: number;
  linked: number;
  created: number;
  unmatched: string[];
  removed: string[];
  runsSeen: number;
  runsNew: number;
  reportsNew: number;
  reportsFilled: number;
};

export type CodexPushInfo = { at: number; source: string; automations: number; runs: number };

const normPath = (p: string) => p.replace(/^\\\\\?\\/, "").replace(/[\\/]+$/, "").toLowerCase();

/** True when this server can read Codex data itself (same machine as the Codex app). */
export function codexIsLocal() {
  return existsSync(path.join(codexHome(), "automations"));
}

export async function lastCodexPush(): Promise<CodexPushInfo | null> {
  const v = await getState("codex.lastSync");
  try {
    return v ? (JSON.parse(v) as CodexPushInfo) : null;
  } catch {
    return null;
  }
}

export async function applyCodexSnapshot(
  snap: CodexSnapshot,
  actor: string,
  opts: { quiet?: boolean } = {},
): Promise<CodexSyncResult> {
  const result: CodexSyncResult = {
    automations: snap.automations.length,
    linked: 0,
    created: 0,
    unmatched: [],
    removed: [],
    runsSeen: 0,
    runsNew: 0,
    reportsNew: 0,
    reportsFilled: 0,
  };
  const sites = await db().select().from(schema.sites);
  const byCodexId = new Map<string, { id: number; siteId: number }>();

  // 1) Link or create dashboard automations.
  for (const ca of snap.automations) {
    const ref = `codex:${ca.id}`;
    const fields = {
      name: ca.name,
      kind: ca.kind,
      schedule: describeRule(ca.rrule),
      scheduleRule: ca.rrule,
      enabled: ca.active,
      updatedAt: new Date(),
    };

    let [existing] = await db().select().from(schema.automations).where(eq(schema.automations.externalRef, ref)).limit(1);
    if (existing) {
      await db().update(schema.automations).set(fields).where(eq(schema.automations.id, existing.id));
    } else {
      const cwd = ca.cwd ? normPath(ca.cwd) : "";
      const lname = ca.name.toLowerCase();
      const site =
        sites.find((s) => cwd && s.repoPath && normPath(s.repoPath) === cwd) ??
        sites.find((s) => lname.includes(s.name.toLowerCase().split(/\s+/).slice(0, 2).join(" ")));
      if (!site) {
        result.unmatched.push(ca.name);
        continue;
      }
      // Adopt the site's unlinked automation of the same kind (e.g. the seeded "GSC report").
      [existing] = await db()
        .select()
        .from(schema.automations)
        .where(
          and(
            eq(schema.automations.siteId, site.id),
            eq(schema.automations.kind, ca.kind),
            isNull(schema.automations.externalRef),
          ),
        )
        .limit(1);
      if (existing) {
        await db().update(schema.automations).set({ ...fields, externalRef: ref }).where(eq(schema.automations.id, existing.id));
        result.linked++;
      } else {
        [existing] = await db()
          .insert(schema.automations)
          .values({
            ...fields,
            siteId: site.id,
            key: slugify(ca.id),
            externalRef: ref,
            description: `Codex ${ca.mode === "heartbeat" ? "heartbeat" : "scheduled"} automation “${ca.id}”${ca.model ? ` · ${ca.model}` : ""}`,
          })
          .returning();
        result.created++;
      }
      // Remember the repository folder (used by local CLI mode and for matching).
      if (ca.mode === "cron" && ca.cwd && !site.repoPath) {
        await db().update(schema.sites).set({ repoPath: ca.cwd }).where(eq(schema.sites.id, site.id));
        site.repoPath = ca.cwd;
      }
    }
    byCodexId.set(ca.id, { id: existing.id, siteId: existing.siteId });
  }

  // 1b) Automations deleted in Codex (e.g. temporary catch-up/retry triggers) are removed here too, with
  // their runs, so their last failure doesn't stay on the Overview forever. Every snapshot carries the full
  // automation list; an empty one (Codex dir unreadable) is never treated as "everything was deleted".
  if (snap.automations.length) {
    const live = new Set(snap.automations.map((a) => `codex:${a.id}`));
    const gone = (
      await db()
        .select({ id: schema.automations.id, name: schema.automations.name, ref: schema.automations.externalRef })
        .from(schema.automations)
        .where(like(schema.automations.externalRef, "codex:%"))
    ).filter((a) => !live.has(a.ref!));
    if (gone.length) {
      const ids = gone.map((a) => a.id);
      await db().delete(schema.runs).where(inArray(schema.runs.automationId, ids));
      await db().delete(schema.automations).where(inArray(schema.automations.id, ids));
      result.removed = gone.map((a) => a.name);
    }
  }

  // 2) Upsert runs.
  const codexRunCount = () => db().$count(schema.runs, eq(schema.runs.source, "codex"));
  const before = await codexRunCount();
  const touched = new Set<number>();
  for (const r of snap.runs) {
    const target = byCodexId.get(r.automationId);
    if (!target) continue;
    const values = {
      status: r.status,
      startedAt: new Date(r.startedAt),
      finishedAt: r.finishedAt ? new Date(r.finishedAt) : null,
      durationMs: r.durationMs,
      summary: r.summary,
      log: r.log,
      metrics: JSON.stringify(r.metrics),
      updatedAt: new Date(),
    };
    await db()
      .insert(schema.runs)
      .values({
        ...values,
        automationId: target.id,
        siteId: target.siteId,
        externalId: r.externalId,
        source: "codex",
        createdAt: new Date(r.startedAt),
      })
      .onConflictDoUpdate({ target: schema.runs.externalId, set: values });
    result.runsSeen++;
    touched.add(target.id);

    // A successful GSC run's Google Doc becomes a report entry (unless Drive sync or a seed already has it).
    if (r.reportDoc && r.finishedAt) {
      if (await recordCodexReport(target.siteId, r.reportDoc, r.finishedAt, r.summary)) result.reportsNew++;
    }
  }

  for (const id of touched) await refreshAutomationStatus(id);
  result.reportsFilled = await backfillReportMetrics();
  result.runsNew = Math.max(0, (await codexRunCount()) - before);

  await setState(
    "codex.lastSync",
    JSON.stringify({
      at: Date.now(),
      source: snap.source,
      automations: snap.automations.length,
      runs: snap.runs.length,
    } satisfies CodexPushInfo),
  );

  if (!opts.quiet || result.created || result.linked || result.removed.length || result.runsNew || result.reportsNew || result.reportsFilled) {
    await audit(
      actor,
      "codex.sync",
      snap.source,
      `${result.automations} automations · ${result.runsSeen} runs (${result.runsNew} new) · ${result.reportsNew} new reports${result.reportsFilled ? ` (${result.reportsFilled} with numbers filled in)` : ""} · ${result.created} created · ${result.linked} linked${result.removed.length ? ` · removed (deleted in Codex): ${result.removed.join(", ")}` : ""}${result.unmatched.length ? ` · unmatched: ${result.unmatched.join(", ")}` : ""}`,
    );
  }
  return result;
}

async function recordCodexReport(siteId: number, docUrl: string, completedAt: number, summary: string) {
  const fileId = driveFileIdFromUrl(docUrl);
  const [existing] = await db()
    .select({ id: schema.reports.id })
    .from(schema.reports)
    .where(fileId ? or(eq(schema.reports.driveFileId, fileId), eq(schema.reports.docUrl, docUrl)) : eq(schema.reports.docUrl, docUrl))
    .limit(1);
  if (existing) return false;
  const [site] = await db().select({ name: schema.sites.name }).from(schema.sites).where(eq(schema.sites.id, siteId));
  const reportDate = new Date(completedAt + 330 * 60_000).toISOString().slice(0, 10); // IST date
  const [created] = await db()
    .insert(schema.reports)
    .values({
      siteId,
      title: `${site?.name ?? "Site"} — Google Search Console Report — ${reportDate}`,
      docUrl,
      driveFileId: fileId,
      reportDate,
      summary: summary.replace(/^GSC report created in Google Docs · /, "").slice(0, 2000),
      source: "codex",
    })
    .onConflictDoNothing()
    .returning({ id: schema.reports.id });
  // Read clicks, impressions, CTR and position from the doc itself.
  if (created && fileId) {
    try {
      await fillReportMetrics(created.id, fileId);
    } catch (err) {
      console.warn("[codex] could not read report metrics:", err instanceof Error ? err.message : err);
    }
  }
  return true;
}

/**
 * Recent reports still without numbers (doc not readable yet, or recorded before metrics were read) are
 * retried on each sync: a few at a time, and only for the last 60 days so unreadable docs stop being tried.
 */
async function backfillReportMetrics(limit = 6) {
  const since = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10);
  const pending = await db()
    .select({ id: schema.reports.id, fileId: schema.reports.driveFileId, docUrl: schema.reports.docUrl })
    .from(schema.reports)
    .where(and(isNull(schema.reports.clicks), gte(schema.reports.reportDate, since)))
    .orderBy(desc(schema.reports.reportDate))
    .limit(limit);
  let filled = 0;
  for (const r of pending) {
    const fileId = r.fileId ?? driveFileIdFromUrl(r.docUrl);
    if (!fileId) continue;
    try {
      if (await fillReportMetrics(r.id, fileId)) filled++;
    } catch (err) {
      console.warn("[codex] could not read report metrics:", err instanceof Error ? err.message : err);
    }
  }
  return filled;
}

// ---------- Local sync (dashboard on the Codex machine) ----------

const gs = globalThis as unknown as { __codexSync?: Promise<CodexSyncResult>; __codexTimer?: NodeJS.Timeout };

/** Reads ~/.codex on this machine and imports it. Concurrent callers share the sync in flight. */
export function syncCodex(actor: string, opts: { quiet?: boolean } = {}): Promise<CodexSyncResult> {
  gs.__codexSync ??= (async () => {
    const { collectCodexSnapshot } = await import("@/lib/codex/reader");
    return applyCodexSnapshot(await collectCodexSnapshot(codexHome(), "this server"), actor, opts);
  })().finally(() => {
    gs.__codexSync = undefined;
  });
  return gs.__codexSync;
}

/** Background sync every CODEX_SYNC_INTERVAL_MIN minutes (started from instrumentation). */
export function startCodexSyncLoop(intervalMin: number) {
  if (gs.__codexTimer || intervalMin <= 0) return;
  const tick = () =>
    syncCodex("system", { quiet: true }).catch((err) =>
      console.error("[codex] sync failed:", err instanceof Error ? err.message : err),
    );
  setTimeout(tick, 5_000).unref();
  gs.__codexTimer = setInterval(tick, intervalMin * 60_000);
  gs.__codexTimer.unref();
}
