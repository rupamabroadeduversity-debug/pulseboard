/**
 * Codex agent: run this on the PC where the Codex app runs. It reads Codex automations and their
 * runs from ~/.codex (read-only) and pushes them to the hosted dashboard's POST /api/v1/codex.
 *
 *   npm run codex:agent            # keeps running, pushes every CODEX_AGENT_INTERVAL_MIN minutes
 *   npm run codex:agent -- --once  # push once and exit (for Task Scheduler / cron)
 *
 * Config (.env.codex-agent in the project folder, or real environment variables):
 *   DASHBOARD_URL=https://your-dashboard.vercel.app
 *   INGEST_TOKEN=<same value as the dashboard's INGEST_TOKEN>
 *   CODEX_HOME=            # optional, defaults to ~/.codex
 *   CODEX_AGENT_INTERVAL_MIN=5
 */
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { collectCodexSnapshot } from "../src/lib/codex/reader";
import type { CodexSnapshot } from "../src/lib/codex/snapshot";

const DASHBOARD_URL = (process.env.DASHBOARD_URL ?? "").replace(/\/+$/, "");
const TOKEN = process.env.INGEST_TOKEN ?? "";
const HOME = process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
const INTERVAL_MIN = Math.max(1, Number(process.env.CODEX_AGENT_INTERVAL_MIN ?? 5) || 5);
const ONCE = process.argv.includes("--once");
const SOURCE = os.hostname().slice(0, 100);
const MAX_BATCH_BYTES = 3_000_000; // stay well under the 4.5 MB request limit on Vercel
const MAX_BATCH_RUNS = 100;

if (!/^https?:\/\//.test(DASHBOARD_URL) || TOKEN.length < 24) {
  console.error("Set DASHBOARD_URL (https://…) and INGEST_TOKEN in .env.codex-agent. See README → Codex agent.");
  process.exit(1);
}

/** Hash of each run as last pushed successfully, so unchanged runs aren't re-sent. */
const pushed = new Map<string, string>();
const hash = (v: unknown) => createHash("sha1").update(JSON.stringify(v)).digest("hex");
const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a);

async function post(body: CodexSnapshot) {
  const res = await fetch(`${DASHBOARD_URL}/api/v1/codex`, {
    method: "POST",
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json", "user-agent": "codex-agent" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 500)}`);
  return JSON.parse(text) as { runsNew: number; reportsNew: number; unmatched: string[] };
}

async function tick() {
  const snap = await collectCodexSnapshot(HOME, SOURCE);
  if (!snap.automations.length) {
    log(`No Codex automations found in ${HOME}. Set CODEX_HOME if Codex stores data elsewhere.`);
    return;
  }
  const changed = snap.runs.filter((r) => pushed.get(r.externalId) !== hash(r));

  // Batch changed runs by size; every request carries all automations (it also acts as a heartbeat).
  const batches: (typeof changed)[] = [[]];
  let size = 0;
  for (const r of changed) {
    const bytes = Buffer.byteLength(JSON.stringify(r));
    const cur = batches.at(-1)!;
    if (cur.length && (size + bytes > MAX_BATCH_BYTES || cur.length >= MAX_BATCH_RUNS)) {
      batches.push([]);
      size = 0;
    }
    batches.at(-1)!.push(r);
    size += bytes;
  }

  let runsNew = 0;
  let reportsNew = 0;
  for (const runs of batches) {
    const r = await post({ ...snap, runs });
    for (const run of runs) pushed.set(run.externalId, hash(run));
    runsNew += r.runsNew;
    reportsNew += r.reportsNew;
    if (r.unmatched.length) log(`Not matched to a dashboard site: ${r.unmatched.join(", ")}`);
  }
  log(`Pushed ${snap.automations.length} automations, ${changed.length} changed runs (${runsNew} new, ${reportsNew} new GSC reports).`);
}

async function main() {
  log(`Codex agent → ${DASHBOARD_URL} (reading ${HOME}${ONCE ? "" : `, every ${INTERVAL_MIN} min`})`);
  for (;;) {
    try {
      await tick();
    } catch (err) {
      log("Push failed:", err instanceof Error ? err.message : err);
      if (ONCE) process.exit(1);
    }
    if (ONCE) return;
    await new Promise((r) => setTimeout(r, INTERVAL_MIN * 60_000));
  }
}

void main();
