import { z } from "zod";
import { audit } from "@/lib/db/queries";
import { env } from "@/lib/env";
import { getState, setState } from "@/lib/services/state";

/**
 * Deploy tracking. Production on Vercel only changes when someone deploys, so code pushed to
 * GitHub can sit undeployed. For every Vercel project linked to a watched GitHub owner, this
 * compares the commit that is live in production with the head of the production branch and
 * lists the commits that are not live yet.
 *
 * Results are stored in app_state (one JSON snapshot) and refreshed when older than
 * DEPLOYS_STALE_MIN minutes, so pages stay fast and the APIs aren't called on every view.
 */

export type DeployStatus = "pending" | "deploying" | "failed" | "blocked" | "current" | "unknown";

export type DeployCommit = { sha: string; message: string; author: string; date: string | null; url: string };

export type DeployItem = {
  projectId: string;
  projectName: string;
  dashboardUrl: string | null;
  domain: string | null;
  repo: string; // owner/name
  repoId: number | string | null;
  branch: string;
  status: DeployStatus;
  /** The production deployment that is live now. */
  live: { sha: string | null; message: string | null; createdAt: number; inspectorUrl: string | null; source: string | null } | null;
  /** Latest commit on the production branch. */
  head: DeployCommit | null;
  pendingCount: number;
  /** True when the live commit is unknown (e.g. deployed from the CLI) and pending commits are counted by date. */
  pendingApprox: boolean;
  /** Pending commits, newest first (at most 20). */
  commits: DeployCommit[];
  compareUrl: string | null;
  /** Newest production deployment attempt after the live one that did not go live. */
  attempt: { state: string; sha: string | null; createdAt: number; inspectorUrl: string | null } | null;
  error?: string;
};

export type DeploySnapshot = { checkedAt: number; team: string | null; items: DeployItem[] };

const SNAPSHOT_KEY = "deploys.snapshot";
const MAX_COMMITS = 20;
const ORDER: Record<DeployStatus, number> = { failed: 0, blocked: 1, pending: 2, deploying: 3, unknown: 4, current: 5 };

// ---------- HTTP ----------

class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

type Query = Record<string, string | number | undefined>;

async function request<T>(base: string, path: string, headers: Record<string, string>, query: Query = {}, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const url = new URL(path, base);
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
  const res = await fetch(url, {
    method: init.method ?? "GET",
    headers: { ...headers, ...(init.body ? { "content-type": "application/json" } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {}
  if (!res.ok) {
    const d = data as { error?: { message?: string }; message?: string } | null;
    throw new ApiError(d?.error?.message || d?.message || `HTTP ${res.status}`, res.status);
  }
  return data as T;
}

/** Strips whitespace and wrapping quotes that often come along when a value is pasted into a dashboard. */
const cleanValue = (v: string | undefined) => (v ?? "").trim().replace(/^(["'])(.*)\1$/, "$2").trim();

/**
 * Accepts the team as an ID (team_…), a slug, a vercel.com/<slug> URL, or the display name
 * ("namanpandey0796-5688's projects" → "namanpandey0796-5688s-projects").
 */
export function vercelTeamScope(raw: string | undefined): { teamId: string } | { slug: string } | Record<string, never> {
  let team = cleanValue(raw).replace(/^https?:\/\/(www\.)?vercel\.com\//i, "").split(/[/?#]/)[0];
  if (!team) return {};
  if (team.startsWith("team_")) return { teamId: team };
  team = team.toLowerCase().replace(/['’]/g, "").replace(/\s+/g, "-");
  return { slug: team };
}

function vercel<T>(path: string, query: Query = {}, init?: { method?: string; body?: unknown }) {
  const e = env();
  const token = cleanValue(e.DEPLOYS_VERCEL_TOKEN);
  if (!token) throw new Error("Deploy tracking is not configured: set DEPLOYS_VERCEL_TOKEN.");
  const scope = vercelTeamScope(e.DEPLOYS_VERCEL_TEAM);
  const teamLabel = "teamId" in scope ? scope.teamId : "slug" in scope ? scope.slug : null;
  return request<T>("https://api.vercel.com", path, { authorization: `Bearer ${token}` }, { ...query, ...scope }, init).catch((err) => {
    if (err instanceof ApiError && err.status === 401) {
      throw new Error("Vercel rejected the token (401): DEPLOYS_VERCEL_TOKEN is invalid, expired or was pasted incorrectly.");
    }
    if (err instanceof ApiError && err.status === 403) {
      throw new Error(
        teamLabel
          ? `Vercel refused access (403) to team “${teamLabel}”. Check DEPLOYS_VERCEL_TEAM is the team slug from vercel.com/<slug>, and that DEPLOYS_VERCEL_TOKEN was created in that account with access to this team.${err.message ? ` Vercel says: ${err.message}` : ""}`
          : `Vercel refused access (403). Set DEPLOYS_VERCEL_TEAM to the team slug and check DEPLOYS_VERCEL_TOKEN.${err.message ? ` Vercel says: ${err.message}` : ""}`,
      );
    }
    throw err;
  });
}

function github<T>(path: string, query: Query = {}) {
  const token = env().DEPLOYS_GITHUB_TOKEN;
  return request<T>("https://api.github.com", path, {
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "user-agent": "pulseboard",
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  }, query);
}

/** Runs fn over items with at most `limit` in flight. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

// ---------- Vercel shapes (only the fields used; everything else passes through) ----------

const projectSchema = z.looseObject({
  id: z.string(),
  name: z.string(),
  link: z
    .looseObject({
      type: z.string().optional(),
      org: z.string().optional(),
      repo: z.string().optional(),
      repoId: z.union([z.number(), z.string()]).optional(),
      productionBranch: z.string().optional(),
    })
    .nullish(),
  targets: z
    .looseObject({
      production: z.looseObject({ id: z.string().optional(), alias: z.array(z.string()).optional() }).nullish(),
    })
    .nullish(),
});
type Project = z.infer<typeof projectSchema>;

const deploymentSchema = z
  .looseObject({
    uid: z.string().optional(),
    id: z.string().optional(),
    state: z.string().optional(),
    readyState: z.string().optional(),
    readySubstate: z.string().nullish(),
    created: z.number().optional(),
    createdAt: z.number().optional(),
    inspectorUrl: z.string().nullish(),
    source: z.string().nullish(),
    alias: z.array(z.string()).nullish(),
    meta: z.record(z.string(), z.unknown()).nullish(),
  })
  .transform((d) => ({
    id: d.uid ?? d.id ?? "",
    state: d.readyState ?? d.state ?? "UNKNOWN",
    substate: d.readySubstate ?? null,
    createdAt: d.created ?? d.createdAt ?? 0,
    inspectorUrl: d.inspectorUrl ?? null,
    source: d.source ?? null,
    alias: d.alias ?? [],
    sha: typeof d.meta?.githubCommitSha === "string" ? d.meta.githubCommitSha : null,
    message: typeof d.meta?.githubCommitMessage === "string" ? d.meta.githubCommitMessage : null,
  }));
type Deployment = z.infer<typeof deploymentSchema>;

async function listProjects(): Promise<Project[]> {
  const out: Project[] = [];
  let from: string | undefined;
  for (let page = 0; page < 20; page++) {
    const r = await vercel<unknown>("/v10/projects", { limit: 100, from });
    // The API has returned both a bare array and { projects, pagination } over time.
    const list = Array.isArray(r) ? r : ((r as { projects?: unknown[] })?.projects ?? []);
    for (const p of list) {
      const parsed = projectSchema.safeParse(p);
      if (parsed.success) out.push(parsed.data);
    }
    const next = Array.isArray(r) ? null : (r as { pagination?: { next?: number | string | null } })?.pagination?.next;
    if (!next || list.length < 100) break;
    from = String(next);
  }
  return out;
}

/** A deployment that is actually serving production (not blocked, failed, building or staged-only). */
const isLive = (d: Deployment) => d.state === "READY" && d.substate !== "STAGED";

/**
 * Production deployments, newest first. Pages further back (up to 100) until one that went live is found,
 * since a run of blocked pushes can push the live deployment off the first page.
 */
async function productionDeployments(projectId: string): Promise<Deployment[]> {
  const out: Deployment[] = [];
  let until: number | undefined;
  for (let page = 0; page < 5; page++) {
    const r = await vercel<{ deployments?: unknown[] }>("/v7/deployments", { projectId, target: "production", limit: 20, until });
    const list = (r.deployments ?? []).flatMap((d) => {
      const parsed = deploymentSchema.safeParse(d);
      return parsed.success && parsed.data.id ? [parsed.data] : [];
    });
    out.push(...list);
    if (list.length < 20 || list.some(isLive)) break;
    until = list.at(-1)!.createdAt;
  }
  return out;
}

async function getDeployment(id: string): Promise<Deployment | null> {
  try {
    const parsed = deploymentSchema.safeParse(await vercel<unknown>(`/v13/deployments/${encodeURIComponent(id)}`));
    return parsed.success && parsed.data.id ? parsed.data : null;
  } catch {
    return null;
  }
}

// ---------- GitHub shapes ----------

type GhCommit = {
  sha: string;
  html_url: string;
  commit: { message: string; author?: { name?: string; date?: string } | null; committer?: { date?: string } | null };
  author?: { login?: string } | null;
};

const toCommit = (c: GhCommit): DeployCommit => ({
  sha: c.sha,
  message: c.commit.message.split("\n")[0].slice(0, 200),
  author: c.author?.login || c.commit.author?.name || "unknown",
  date: c.commit.author?.date ?? c.commit.committer?.date ?? null,
  url: c.html_url,
});

const path = (repo: string, rest: string) => `/repos/${repo.split("/").map(encodeURIComponent).join("/")}${rest}`;

// ---------- Check ----------

function watchedOwners() {
  return env()
    .DEPLOYS_GITHUB_OWNERS.split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

async function checkProject(p: Project, teamSlug: string | null): Promise<DeployItem> {
  const link = p.link!;
  const repo = `${link.org}/${link.repo}`;
  const branch = link.productionBranch || "main";
  const item: DeployItem = {
    projectId: p.id,
    projectName: p.name,
    dashboardUrl: teamSlug ? `https://vercel.com/${teamSlug}/${p.name}` : null,
    domain: p.targets?.production?.alias?.find((a) => !a.endsWith(".vercel.app")) ?? p.targets?.production?.alias?.[0] ?? null,
    repo,
    repoId: link.repoId ?? null,
    branch,
    status: "unknown",
    live: null,
    head: null,
    pendingCount: 0,
    pendingApprox: false,
    commits: [],
    compareUrl: null,
    attempt: null,
  };

  try {
    const deployments = await productionDeployments(p.id);
    // targets.production is the newest production *attempt*, which can be a BLOCKED or failed deployment.
    // Use it only if it actually went live (it can be older than the newest READY one after a rollback);
    // otherwise production is still served by the newest deployment that went live.
    const targetId = p.targets?.production?.id;
    const target = targetId ? (deployments.find((d) => d.id === targetId) ?? (await getDeployment(targetId))) : null;
    const live = (target && isLive(target) ? target : null) ?? deployments.find(isLive) ?? null;
    if (live) {
      item.live = { sha: live.sha, message: live.message, createdAt: live.createdAt, inspectorUrl: live.inspectorUrl, source: live.source };
      if (!item.domain) item.domain = live.alias.find((a) => !a.endsWith(".vercel.app")) ?? live.alias[0] ?? null;
      if (!item.dashboardUrl && live.inspectorUrl) item.dashboardUrl = live.inspectorUrl.replace(/\/[^/]+$/, "");
    }
    const newest = deployments[0];
    if (newest && newest.id !== live?.id && newest.createdAt > (live?.createdAt ?? 0)) {
      item.attempt = {
        state: newest.state === "READY" && newest.substate === "STAGED" ? "STAGED" : newest.state,
        sha: newest.sha,
        createdAt: newest.createdAt,
        inspectorUrl: newest.inspectorUrl,
      };
      if (!item.dashboardUrl && newest.inspectorUrl) item.dashboardUrl = newest.inspectorUrl.replace(/\/[^/]+$/, "");
    }

    let head: GhCommit;
    try {
      head = await github<GhCommit>(path(repo, `/commits/${encodeURIComponent(branch)}`));
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        throw new Error(
          env().DEPLOYS_GITHUB_TOKEN
            ? `GitHub can't see ${repo} (branch ${branch}). Give DEPLOYS_GITHUB_TOKEN read access to this repository.`
            : `GitHub can't see ${repo}. Set DEPLOYS_GITHUB_TOKEN (read access to the repositories).`,
        );
      }
      throw err;
    }
    item.head = toCommit(head);

    if (live?.sha && live.sha === head.sha) {
      item.pendingCount = 0;
    } else if (live?.sha) {
      try {
        const cmp = await github<{ status: string; ahead_by: number; commits: GhCommit[]; html_url: string }>(
          path(repo, `/compare/${live.sha}...${head.sha}`),
          { per_page: 100 },
        );
        item.pendingCount = cmp.status === "behind" || cmp.status === "identical" ? 0 : cmp.ahead_by;
        item.commits = cmp.commits.slice(-MAX_COMMITS).reverse().map(toCommit);
        item.compareUrl = cmp.html_url;
      } catch (err) {
        // The live commit is gone from the repository (force push): fall back to counting by date.
        if (!(err instanceof ApiError && (err.status === 404 || err.status === 422))) throw err;
        await countSince(item, live.createdAt);
      }
    } else {
      // No production deployment yet, or one made from the CLI without Git metadata.
      await countSince(item, live?.createdAt ?? null);
    }

    if (item.pendingCount === 0) item.status = "current";
    else if (item.attempt?.state === "BLOCKED") item.status = "blocked";
    else if (item.attempt?.state === "ERROR") item.status = "failed";
    else if (item.attempt && ["BUILDING", "QUEUED", "INITIALIZING"].includes(item.attempt.state) && (!item.attempt.sha || item.attempt.sha === head.sha)) {
      item.status = "deploying";
    } else item.status = "pending";
  } catch (err) {
    item.status = "unknown";
    item.error = err instanceof Error ? err.message : String(err);
  }
  return item;
}

async function countSince(item: DeployItem, since: number | null) {
  const list = await github<GhCommit[]>(path(item.repo, "/commits"), {
    sha: item.branch,
    per_page: 100,
    since: since ? new Date(since).toISOString() : undefined,
  });
  item.pendingCount = list.length;
  item.pendingApprox = true;
  item.commits = list.slice(0, MAX_COMMITS).map(toCommit);
}

async function collect(): Promise<DeploySnapshot> {
  const owners = watchedOwners();
  const scope = vercelTeamScope(env().DEPLOYS_VERCEL_TEAM);
  const teamSlug = "slug" in scope ? scope.slug : null;
  const team = "teamId" in scope ? scope.teamId : teamSlug;
  const projects = (await listProjects()).filter(
    (p) => p.link?.type === "github" && p.link.org && p.link.repo && (!owners.length || owners.includes(p.link.org.toLowerCase())),
  );
  const items = await mapLimit(projects, 4, (p) => checkProject(p, teamSlug));
  items.sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.pendingCount - a.pendingCount || a.projectName.localeCompare(b.projectName));
  return { checkedAt: Date.now(), team, items };
}

// ---------- Snapshot ----------

export async function readDeploySnapshot(): Promise<DeploySnapshot | null> {
  const raw = await getState(SNAPSHOT_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as DeploySnapshot;
  } catch {
    return null;
  }
}

let inflight: Promise<DeploySnapshot> | null = null;

/** Checks every watched project now. Concurrent callers share one check. */
export function refreshDeploys(): Promise<DeploySnapshot> {
  inflight ??= collect()
    .then(async (snap) => {
      await setState(SNAPSHOT_KEY, JSON.stringify(snap));
      return snap;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/**
 * The stored snapshot, refreshed first when it is older than DEPLOYS_STALE_MIN.
 * If the refresh fails, the stored snapshot is returned along with the error.
 */
export async function getDeploySnapshot(): Promise<{ snapshot: DeploySnapshot | null; error: string | null }> {
  const stored = await readDeploySnapshot();
  if (!env().DEPLOYS_VERCEL_TOKEN) return { snapshot: stored, error: null };
  if (stored && Date.now() - stored.checkedAt < env().DEPLOYS_STALE_MIN * 60_000) return { snapshot: stored, error: null };
  try {
    return { snapshot: await refreshDeploys(), error: null };
  } catch (err) {
    return { snapshot: stored, error: err instanceof Error ? err.message : String(err) };
  }
}

export const needsDeploy = (i: DeployItem) => i.status !== "current" && i.status !== "unknown";

/** Plain-text list to paste into chat: what to deploy, and where. */
export function deploySummaryText(snap: DeploySnapshot, checkedLabel: string) {
  const todo = snap.items.filter(needsDeploy);
  if (!todo.length) return `All production deployments are up to date (checked ${checkedLabel}).`;
  const lines = todo.map((i, n) => {
    const count = `${i.pendingCount}${i.pendingApprox && i.pendingCount >= 100 ? "+" : ""} commit${i.pendingCount === 1 ? "" : "s"}`;
    const latest = i.head ? ` · latest: "${i.head.message}" by ${i.head.author}` : "";
    const note = i.status === "blocked" ? " · last deploy was blocked" : i.status === "failed" ? " · last deploy failed" : i.status === "deploying" ? " · deploying now" : "";
    const link = i.dashboardUrl ? `\n   ${i.dashboardUrl}` : "";
    return `${n + 1}. ${i.projectName} (${i.repo}, ${i.branch}): ${count} not in production${latest}${note}${link}`;
  });
  return `Pending production deploys (checked ${checkedLabel}):\n${lines.join("\n")}`;
}

type DeployResult = { projectId: string; projectName: string; sha: string; inspectorUrl: string | null };

function assertTriggerAllowed() {
  if (!env().DEPLOYS_ALLOW_TRIGGER) throw new Error("Deploying from the dashboard is turned off (DEPLOYS_ALLOW_TRIGGER).");
}

/** Starts a production deployment of the branch head and marks the item as deploying (caller saves the snapshot). */
async function startDeploy(item: DeployItem, actor: string): Promise<DeployResult> {
  if (!item.head || item.repoId === null) throw new Error(`Can't deploy ${item.projectName}: its GitHub link or latest commit is unknown.`);
  const d = await vercel<{ id?: string; readyState?: string; inspectorUrl?: string | null }>(
    "/v13/deployments",
    { skipAutoDetectionConfirmation: 1 },
    {
      method: "POST",
      body: {
        name: item.projectName,
        project: item.projectId,
        target: "production",
        gitSource: { type: "github", repoId: item.repoId, ref: item.branch, sha: item.head.sha },
      },
    },
  );
  await audit(actor, "deploy.production", item.projectName, `${item.repo}@${item.branch} ${item.head.sha.slice(0, 7)} → ${d.id ?? "?"}`);
  item.status = "deploying";
  item.attempt = { state: d.readyState ?? "QUEUED", sha: item.head.sha, createdAt: Date.now(), inspectorUrl: d.inspectorUrl ?? null };
  return { projectId: item.projectId, projectName: item.projectName, sha: item.head.sha, inspectorUrl: d.inspectorUrl ?? null };
}

/** Deploys the head of the production branch to production. Only projects from the last check are accepted. */
export async function deployToProduction(projectId: string, actor: string) {
  assertTriggerAllowed();
  const snap = await readDeploySnapshot();
  const item = snap?.items.find((i) => i.projectId === projectId);
  if (!snap || !item) throw new Error("Project not found in the latest check. Click “Check now” and try again.");
  const r = await startDeploy(item, actor);
  await setState(SNAPSHOT_KEY, JSON.stringify(snap));
  return r;
}

/** Projects a bulk deploy would include: "pending" = waiting for a deploy, "all" = every deployable project. */
export const deployableFor = (scope: "pending" | "all") => (i: DeployItem) =>
  Boolean(i.head && i.repoId !== null && i.status !== "deploying" && i.status !== "unknown") && (scope === "all" || needsDeploy(i));

/**
 * Deploys several projects one after another, from one snapshot read and one write, so bulk deploys
 * can't overwrite each other's state. `skip` filters out projects (e.g. rate-limited ones) before deploying.
 */
export async function deployManyToProduction(scope: "pending" | "all", actor: string, skip: (projectId: string) => Promise<boolean> = async () => false) {
  assertTriggerAllowed();
  const snap = await readDeploySnapshot();
  if (!snap) throw new Error("No check yet. Click “Check now” and try again.");
  const targets = snap.items.filter(deployableFor(scope));
  const started: DeployResult[] = [];
  const failed: { projectName: string; error: string }[] = [];
  const skipped: string[] = [];
  for (const item of targets) {
    if (await skip(item.projectId)) {
      skipped.push(item.projectName);
      continue;
    }
    try {
      started.push(await startDeploy(item, actor));
    } catch (err) {
      failed.push({ projectName: item.projectName, error: err instanceof Error ? err.message : String(err) });
    }
  }
  if (started.length) await setState(SNAPSHOT_KEY, JSON.stringify(snap));
  return { started, failed, skipped, total: targets.length };
}
