import { createReadStream, existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { parse as parseToml } from "smol-toml";
import { withTimeZone } from "@/lib/schedule";
import type { CodexSnapshot, CodexSnapshotRun } from "./snapshot";

type AutomationKind = CodexSnapshot["automations"][number]["kind"];
type RunStatus = CodexSnapshotRun["status"];

/**
 * Reads Codex (desktop/CLI) automations and their run history from the local Codex data directory:
 *   automations/<id>/automation.toml   → automation definition (name, schedule, status, cwd)
 *   state_N.sqlite (threads table)     → one thread per scheduled ("cron") run
 *   sessions/…/rollout-*.jsonl         → task_started / task_complete events with timing + final report
 * "Heartbeat" automations post turns into an existing thread; those turns are identified by the
 * <heartbeat><automation_id>…</automation_id> envelope in the final message.
 * Read-only: nothing in the Codex directory is modified.
 */

type CodexAutomation = {
  id: string;
  name: string;
  kind: string; // "cron" | "heartbeat"
  status: string;
  rrule: string;
  cwds: string[];
  model?: string;
  targetThreadId?: string;
  dir: string;
};

type Turn = {
  threadId: string;
  turnId: string;
  trigger?: string;
  startedAt?: number; // ms
  completedAt?: number; // ms
  durationMs?: number;
  message?: string;
};

const RUNNING_WINDOW_MS = 3 * 3600_000;
const normPath = (p: string) => p.replace(/^\\\\\?\\/, "").replace(/[\\/]+$/, "").toLowerCase();

// ---------- Reading Codex data ----------

async function readAutomations(home: string): Promise<CodexAutomation[]> {
  const root = path.join(home, "automations");
  if (!existsSync(root)) return [];
  const out: CodexAutomation[] = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const file = path.join(root, entry.name, "automation.toml");
    if (!existsSync(file)) continue;
    try {
      const t = parseToml(await readFile(file, "utf8")) as Record<string, unknown>;
      out.push({
        id: String(t.id ?? entry.name),
        name: String(t.name ?? entry.name),
        kind: String(t.kind ?? "cron"),
        status: String(t.status ?? "ACTIVE"),
        rrule: String(t.rrule ?? ""),
        cwds: Array.isArray(t.cwds) ? t.cwds.map(String) : [],
        model: t.model ? String(t.model) : undefined,
        targetThreadId: t.target_thread_id ? String(t.target_thread_id) : undefined,
        dir: path.join(root, entry.name),
      });
    } catch (err) {
      console.warn(`[codex] could not parse ${file}:`, err instanceof Error ? err.message : err);
    }
  }
  return out;
}

type ThreadRow = { id: string; rollout_path: string; cwd: string; thread_source: string | null };

/** Newest versioned Codex database, e.g. state_5.sqlite. */
async function latestDb(home: string, prefix: string) {
  const re = new RegExp(`^${prefix}_(\\d+)\\.sqlite$`);
  const files = (await readdir(home)).filter((f) => re.test(f));
  const latest = files.sort((a, b) => Number(b.match(re)![1]) - Number(a.match(re)![1]))[0];
  return latest ? path.join(home, latest) : null;
}

/** Reads automation threads (and heartbeat target threads) from Codex's state database. */
async function readThreads(home: string, heartbeatThreadIds: string[]): Promise<ThreadRow[]> {
  const latest = await latestDb(home, "state");
  if (!latest) return [];
  const { DatabaseSync } = await import("node:sqlite");
  const sqlite = new DatabaseSync(latest, { readOnly: true });
  try {
    const placeholders = heartbeatThreadIds.map(() => "?").join(",") || "''";
    return sqlite
      .prepare(
        `select id, rollout_path, cwd, thread_source from threads
         where thread_source = 'automation' or id in (${placeholders})`,
      )
      .all(...heartbeatThreadIds) as ThreadRow[];
  } finally {
    sqlite.close();
  }
}

/**
 * Fallback for threads whose rollout file was archived or deleted: Codex's turn-history database keeps
 * each turn's timing and the id of its final agent message.
 */
async function readHistoryTurns(home: string, threadIds: string[]): Promise<Map<string, Turn[]>> {
  const out = new Map<string, Turn[]>();
  const file = await latestDb(home, "thread_history");
  if (!file || !threadIds.length) return out;
  const { DatabaseSync } = await import("node:sqlite");
  const sqlite = new DatabaseSync(file, { readOnly: true });
  try {
    const rows = sqlite
      .prepare(
        `select t.thread_id, t.turn_id, t.status, t.started_at, t.completed_at, t.duration_ms, i.item_json
         from thread_turns t
         left join thread_items i on i.thread_id = t.thread_id and i.item_id = t.final_agent_item_id
         where t.thread_id in (${threadIds.map(() => "?").join(",")})`,
      )
      .all(...threadIds) as {
      thread_id: string;
      turn_id: string;
      status: string;
      started_at: number | null;
      completed_at: number | null;
      duration_ms: number | null;
      item_json: string | null;
    }[];
    for (const r of rows) {
      let message: string | undefined;
      try {
        message = r.item_json ? (JSON.parse(r.item_json) as { text?: string }).text : undefined;
      } catch {}
      const done = r.status === "completed" && r.completed_at;
      const turn: Turn = {
        threadId: r.thread_id,
        turnId: r.turn_id,
        startedAt: r.started_at ? r.started_at * 1000 : undefined,
        completedAt: done ? r.completed_at! * 1000 : undefined,
        durationMs: r.duration_ms ?? undefined,
        message: done ? (message ?? "") : undefined,
      };
      out.set(r.thread_id, [...(out.get(r.thread_id) ?? []), turn]);
    }
  } finally {
    sqlite.close();
  }
  return out;
}

// Parsed rollouts are cached by size + mtime so periodic syncs only re-read files that changed.
type RolloutInfo = { size: number; mtimeMs: number; turns: Turn[]; automationIds: string[] };
const g = globalThis as unknown as { __codexRolloutCache?: Map<string, RolloutInfo> };
const cache = (g.__codexRolloutCache ??= new Map());

async function readRollout(file: string, threadId: string, knownIds: string[]): Promise<RolloutInfo | null> {
  const p = file.replace(/^\\\\\?\\/, "");
  if (!existsSync(p)) return null;
  const st = await stat(p);
  const hit = cache.get(p);
  if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) return hit;

  const turns = new Map<string, Turn>();
  const automationIds = new Set<string>();
  const idPattern = /[\\/]\.codex[\\/]+automations[\\/]+([a-z0-9][a-z0-9-]*)/gi;
  const rl = readline.createInterface({ input: createReadStream(p, { encoding: "utf8" }), crlfDelay: Infinity });
  for await (const line of rl) {
    // Workspace roots of automation runs include ~/.codex/automations/<id>.
    if (line.includes("automations")) {
      for (const m of line.replaceAll("\\\\", "\\").matchAll(idPattern)) {
        if (knownIds.includes(m[1])) automationIds.add(m[1]);
      }
    }
    if (!line.includes('"task_started"') && !line.includes('"task_complete"')) continue;
    let ev: { payload?: Record<string, unknown> };
    try {
      ev = JSON.parse(line);
    } catch {
      continue;
    }
    const pl = ev.payload ?? {};
    const turnId = String(pl.turn_id ?? "");
    if (!turnId) continue;
    const turn = turns.get(turnId) ?? { threadId, turnId };
    if (pl.type === "task_started") {
      turn.startedAt = typeof pl.started_at === "number" ? pl.started_at * 1000 : undefined;
      turn.trigger = (pl.turn_attribution as { turn_trigger?: string } | undefined)?.turn_trigger;
    } else if (pl.type === "task_complete") {
      if (typeof pl.started_at === "number") turn.startedAt ??= pl.started_at * 1000;
      turn.completedAt = typeof pl.completed_at === "number" ? pl.completed_at * 1000 : undefined;
      turn.durationMs = typeof pl.duration_ms === "number" ? pl.duration_ms : undefined;
      turn.message = typeof pl.last_agent_message === "string" ? pl.last_agent_message : "";
    }
    turns.set(turnId, turn);
  }
  const info = { size: st.size, mtimeMs: st.mtimeMs, turns: [...turns.values()], automationIds: [...automationIds] };
  cache.set(p, info);
  return info;
}

// ---------- Interpreting runs ----------

const FAILURE = /could not run|was blocked|could not be (completed|created|generated)|unable to (complete|run|access)|no google doc was created|did not (create|complete)|run failed|aborted/i;

function heartbeatEnvelope(message: string) {
  const id = message.match(/<automation_id>\s*([^<\s]+)\s*<\/automation_id>/)?.[1];
  if (!id) return null;
  const body =
    message
      .match(/<message>([\s\S]*?)<\/message>/)?.[1]
      ?.replace(/^\s*<!\[CDATA\[/, "")
      .replace(/\]\]>\s*$/, "")
      .trim() ?? message;
  return { id, body };
}

function firstLine(text: string) {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !/^\[.*\]\(https?:\/\/[^)]+\)$/.test(l));
  // "Created one draft, ready for review:" → include the line that follows.
  const line = lines[0]?.endsWith(":") && lines[1] ? `${lines[0]} ${lines[1]}` : (lines[0] ?? "");
  return line
    .replace(/\*\*/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^[-*]\s+/, "")
    .slice(0, 400);
}

/** Post title and route mentioned in a blog run's final message (used when no post JSON exists). */
function postFromMessage(text: string) {
  const head = text.split("\n").slice(0, 4).join("\n");
  const title = (head.match(/[“"]([^”"\n]{8,200}?)\.?[”"]/) ?? head.match(/\*\*([^*\n]{8,200})\*\*/))?.[1]?.trim();
  const slug = text.match(/\/blog\/([a-z0-9][a-z0-9-]{2,150})/)?.[1];
  return { postTitle: title ?? null, postSlug: slug ?? null, postRoute: slug ? `/blog/${slug}` : null };
}

function classify(turn: Turn, body: string, kind: "heartbeat" | "cron"): RunStatus {
  if (turn.completedAt === undefined) {
    return turn.startedAt && Date.now() - turn.startedAt < RUNNING_WINDOW_MS ? "running" : "failed";
  }
  const head = kind === "heartbeat" ? body : body.split("\n").slice(0, 2).join("\n");
  if (FAILURE.test(head)) return "failed";
  if (kind === "heartbeat") return /docs\.google\.com\/document\/d\//.test(body) ? "success" : "warning";
  return "success";
}

/** Finds the post/article JSON a blog run wrote, by the run's date in the automation folder. */
async function blogArtifact(dir: string, startedAt: number | undefined) {
  if (!startedAt) return null;
  const day = new Date(startedAt + 330 * 60_000).toISOString().slice(0, 10); // IST date
  try {
    const file = (await readdir(dir)).find((f) => f.endsWith(".json") && f.includes(day));
    if (!file) return null;
    const j = JSON.parse(await readFile(path.join(dir, file), "utf8")) as Record<string, unknown>;
    return {
      postTitle: typeof j.title === "string" ? j.title : null,
      postSlug: typeof j.slug === "string" ? j.slug : null,
      postRoute: typeof j.slug === "string" ? `/blog/${j.slug}` : null,
      category: typeof j.category === "string" ? j.category : null,
      publishedAt: typeof j.publishedAt === "string" ? j.publishedAt : null,
    };
  } catch {
    return null;
  }
}

function kindFor(a: CodexAutomation): AutomationKind {
  const s = `${a.id} ${a.name}`.toLowerCase();
  if (s.includes("blog")) return "blog";
  if (s.includes("gsc") || s.includes("search console")) return "gsc";
  return "seo";
}

/** Codex app directives → readable text: file citations become links, UI hints (::inbox-item{…}) are dropped. */
function cleanLog(body: string) {
  return body
    .replace(/^:codex-file-citation\{path="([^"]+)"[^}]*\}[ \t]*$/gim, (_, url: string) =>
      /^https?:\/\//.test(url) ? `[${url.includes("docs.google.com") ? "Open Google Doc" : "Open file"}](${url})` : "",
    )
    .replace(/^::[a-z-]+\{.*\}[ \t]*$/gim, "")
    .trim()
    .slice(0, 200_000);
}

// ---------- Snapshot ----------

/** Reads every Codex automation and its runs from `home` (e.g. ~/.codex). Read-only. */
export async function collectCodexSnapshot(home: string, source = "local"): Promise<CodexSnapshot> {
  const codexAutos = await readAutomations(home);
  const snapshot: CodexSnapshot = {
    source,
    collectedAt: Date.now(),
    automations: codexAutos.map((a) => ({
      id: a.id,
      name: a.name,
      kind: kindFor(a),
      mode: a.kind === "heartbeat" ? "heartbeat" : "cron",
      active: a.status.toUpperCase() === "ACTIVE",
      // Codex reads a rule without TZID in this PC's zone; pin it so the hosted (UTC) dashboard agrees.
      rrule: withTimeZone(a.rrule, Intl.DateTimeFormat().resolvedOptions().timeZone),
      cwd: a.cwds[0] ? a.cwds[0].replace(/^\\\\\?\\/, "") : null,
      model: a.model ?? null,
    })),
    runs: [],
  };
  if (!codexAutos.length) return snapshot;

  const knownIds = codexAutos.map((a) => a.id);
  const heartbeatThreads = [...new Set(codexAutos.map((a) => a.targetThreadId).filter((x): x is string => Boolean(x)))];
  let threads: ThreadRow[] = [];
  try {
    threads = await readThreads(home, heartbeatThreads);
  } catch (err) {
    console.warn("[codex] could not read Codex state database:", err instanceof Error ? err.message : err);
  }

  const rollouts = new Map<string, RolloutInfo>();
  for (const th of threads) {
    const info = await readRollout(th.rollout_path, th.id, knownIds);
    if (info) rollouts.set(th.id, info);
  }
  let history = new Map<string, Turn[]>();
  try {
    history = await readHistoryTurns(
      home,
      threads.filter((t) => !rollouts.has(t.id)).map((t) => t.id),
    );
  } catch (err) {
    console.warn("[codex] could not read Codex turn history:", err instanceof Error ? err.message : err);
  }

  const manualTurns: { th: ThreadRow; turn: Turn }[] = [];
  for (const th of threads) {
    const info = rollouts.get(th.id) ?? { turns: history.get(th.id) ?? [], automationIds: [] };
    const isHeartbeatThread = heartbeatThreads.includes(th.id);
    for (const turn of info.turns) {
      let codexId: string | undefined;
      let body = turn.message ?? "";
      let mode: "heartbeat" | "cron" = "cron";

      const envelope = turn.message ? heartbeatEnvelope(turn.message) : null;
      if (envelope) {
        codexId = envelope.id;
        body = envelope.body;
        mode = "heartbeat";
      } else if (isHeartbeatThread && th.thread_source !== "automation") {
        manualTurns.push({ th, turn }); // a chat turn in the heartbeat's thread: checked for manual catch-ups below
        continue;
      } else if (th.thread_source === "automation") {
        codexId =
          info.automationIds[0] ??
          codexAutos.find((a) => a.kind === "cron" && a.cwds.some((c) => normPath(c) === normPath(th.cwd)))?.id;
      }
      const ca = codexAutos.find((a) => a.id === codexId);
      if (!ca || !turn.startedAt) continue;

      const status = classify(turn, body, mode);
      const docUrl = body.match(/https:\/\/docs\.google\.com\/document\/d\/[\w-]+/)?.[0] ?? null;
      const isBlog = kindFor(ca) === "blog";
      const artifact = isBlog && turn.completedAt ? await blogArtifact(ca.dir, turn.startedAt) : null;
      const fromMessage = isBlog && status !== "failed" && turn.completedAt ? postFromMessage(body) : null;
      const metrics = Object.fromEntries(
        Object.entries({
          ...(fromMessage ?? {}),
          ...Object.fromEntries(Object.entries(artifact ?? {}).filter(([, v]) => v !== null)),
          reportDoc: docUrl,
          codexThread: th.id,
        }).filter(([, v]) => v !== null),
      ) as Record<string, string>;
      const summary =
        status === "running"
          ? "Codex is running this automation now"
          : turn.completedAt === undefined
            ? "Run started but never completed (interrupted or closed)"
            : mode === "heartbeat" && status === "success"
              ? `GSC report created in Google Docs · ${firstLine(body)}`
              : firstLine(body) || "Completed";

      snapshot.runs.push({
        externalId: `codex:${th.id}:${turn.turnId}`,
        automationId: ca.id,
        status,
        startedAt: turn.startedAt,
        finishedAt: turn.completedAt ?? null,
        durationMs: turn.durationMs ?? (turn.completedAt ? turn.completedAt - turn.startedAt : null),
        summary: summary.slice(0, 2000),
        log: cleanLog(body),
        metrics,
        reportDoc: mode === "heartbeat" && status === "success" ? docUrl : null,
      });
    }
  }
  snapshot.runs.push(...manualCatchups(manualTurns, codexAutos, snapshot.runs));
  snapshot.runs.sort((a, b) => a.startedAt - b.startedAt);
  return snapshot;
}

/**
 * GSC reports created by hand in the heartbeat's chat thread (e.g. "the automation didn't run, do it now").
 * Each Google Doc first produced in such a turn becomes a successful manual run of the automation whose
 * site is named next to the link. Docs already linked by an earlier run (recaps) are not counted again.
 */
function manualCatchups(
  turns: { th: ThreadRow; turn: Turn }[],
  autos: CodexAutomation[],
  existing: CodexSnapshot["runs"],
): CodexSnapshot["runs"] {
  const DOC = /https:\/\/docs\.google\.com\/document\/d\/([\w-]{20,})/g;
  const seen = new Set<string>();
  for (const r of existing) for (const m of r.log.matchAll(DOC)) seen.add(m[1]);

  const out: CodexSnapshot["runs"] = [];
  const ordered = [...turns].sort((a, b) => (a.turn.startedAt ?? 0) - (b.turn.startedAt ?? 0));
  for (const { th, turn } of ordered) {
    const body = turn.message ?? "";
    if (!turn.completedAt || !turn.startedAt || !body.includes("docs.google.com/document")) continue;
    const candidates = autos.filter((a) => a.kind === "heartbeat" && a.targetThreadId === th.id);
    const labels = candidates.map((a) => ({
      auto: a,
      label: a.name.replace(/\s*(gsc|google search console)\s*report\s*$/i, "").trim().toLowerCase(),
    }));

    for (const m of body.matchAll(DOC)) {
      const docId = m[1];
      if (seen.has(docId)) continue;
      // The site named closest before the link (same bullet or link text) owns the doc.
      const before = body.slice(Math.max(0, m.index - 600), m.index).toLowerCase();
      let best: { auto: CodexAutomation; at: number } | null = null;
      for (const { auto, label } of labels) {
        const at = label ? before.lastIndexOf(label) : -1;
        if (at >= 0 && (!best || at > best.at)) best = { auto, at };
      }
      if (!best) continue;
      seen.add(docId);
      const docUrl = `https://docs.google.com/document/d/${docId}`;
      out.push({
        externalId: `codex:${th.id}:${turn.turnId}:${best.auto.id}`,
        automationId: best.auto.id,
        status: "success",
        startedAt: turn.startedAt,
        finishedAt: turn.completedAt,
        durationMs: turn.durationMs ?? turn.completedAt - turn.startedAt,
        summary: "Manual catch-up in Codex chat · GSC report created in Google Docs",
        log: cleanLog(body),
        metrics: { reportDoc: docUrl, codexThread: th.id, trigger: "manual" },
        reportDoc: docUrl,
      });
    }
  }
  return out;
}
