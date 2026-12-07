import { Suspense } from "react";
import { AlertTriangle, CheckCircle2, ExternalLink, GitBranch, GitCommitHorizontal, Rocket } from "lucide-react";
import { Card, CardHeader, EmptyState, PageHeader, PageSkeleton, StatTile, buttonClass, cx } from "@/components/ui";
import { CheckDeploysButton, CopyTextButton, DeployAllButton, DeployButton } from "@/components/actions-ui";
import { integrations } from "@/lib/env";
import { fmtDateTime, timeAgo } from "@/lib/format";
import { requestNow } from "@/lib/now";
import { deployableFor, deploySummaryText, getDeploySnapshot, needsDeploy, type DeployItem, type DeployStatus } from "@/lib/services/deploys";

export const metadata = { title: "Deploys" };

export default function DeploysPage() {
  return (
    <>
      <PageHeader
        title="Deploys"
        description="Vercel projects whose production deployment is behind GitHub. Pushing doesn't deploy these projects, so each one listed here needs a manual production deploy."
        actions={<CheckDeploysButton />}
      />
      <Suspense fallback={<PageSkeleton />}>
        <Content />
      </Suspense>
    </>
  );
}

const STATUS: Record<DeployStatus, { label: string; className: string }> = {
  pending: { label: "Needs deploy", className: "border-warn-text/30 bg-warn-soft text-warn-text" },
  blocked: { label: "Blocked", className: "border-bad-text/30 bg-bad-soft text-bad-text" },
  failed: { label: "Build failed", className: "border-bad-text/30 bg-bad-soft text-bad-text" },
  deploying: { label: "Deploying", className: "border-accent-text/30 bg-accent-soft text-accent-text" },
  current: { label: "Up to date", className: "border-good-text/30 bg-good-soft text-good-text" },
  unknown: { label: "Unknown", className: "" },
};

function StatusPill({ status }: { status: DeployStatus }) {
  return (
    <span
      className={cx(
        "inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] font-medium",
        STATUS[status].className || "border-border bg-surface-2 text-muted",
      )}
    >
      {STATUS[status].label}
    </span>
  );
}

const short = (sha: string | null | undefined) => (sha ? sha.slice(0, 7) : "—");
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

async function Content() {
  const now = await requestNow();
  const i = integrations();
  if (!i.deploys) return <SetupCard />;

  const { snapshot, error } = await getDeploySnapshot();
  const items = snapshot?.items ?? [];
  const todo = items.filter(needsDeploy);
  const current = items.filter((x) => x.status === "current");
  const unknown = items.filter((x) => x.status === "unknown");
  const commits = todo.reduce((n, x) => n + x.pendingCount, 0);
  const oldest = todo
    .flatMap((x) => x.commits.at(-1)?.date ?? [])
    .map((d) => new Date(d))
    .sort((a, b) => a.getTime() - b.getTime())[0];
  const checked = snapshot ? new Date(snapshot.checkedAt) : null;
  const deployPending = i.deployTrigger ? items.filter(deployableFor("pending")).map((x) => x.projectName) : [];
  const deployAll = i.deployTrigger ? items.filter(deployableFor("all")).map((x) => x.projectName) : [];

  return (
    <div className="space-y-6">
      {error ? (
        <p role="alert" className="flex items-start gap-2 rounded-lg bg-bad-soft px-4 py-3 text-sm text-bad-text">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            Couldn&apos;t check Vercel and GitHub: {error}
            {snapshot ? ` Showing the last successful check from ${timeAgo(checked, now)}.` : ""}
          </span>
        </p>
      ) : null}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatTile label="Waiting for deploy" value={<span className="tabular">{todo.length}</span>} icon={Rocket} sub={`of ${plural(items.length, "project")}`} />
        <StatTile
          label="Commits not live"
          value={<span className="tabular">{commits}</span>}
          icon={GitCommitHorizontal}
          sub={oldest ? `oldest from ${timeAgo(oldest, now)}` : "Nothing waiting"}
        />
        <StatTile label="Up to date" value={<span className="tabular">{current.length}</span>} icon={CheckCircle2} sub={unknown.length ? `${unknown.length} couldn't be checked` : "Production matches GitHub"} />
        <StatTile label="Last checked" value={checked ? timeAgo(checked, now) : "—"} icon={GitBranch} sub={checked ? fmtDateTime(checked) : "Not checked yet"} />
      </div>

      <Card>
        <CardHeader
          title="Waiting for a production deploy"
          description="Newest commits first. Deploy the latest commit of the production branch."
          action={
            snapshot ? (
              <div className="flex flex-wrap items-center justify-end gap-2">
                <CopyTextButton text={deploySummaryText(snapshot, checked ? fmtDateTime(checked) : "now")} />
                <DeployAllButton scope="pending" projects={deployPending} label={`Deploy all (${deployPending.length})`} />
              </div>
            ) : null
          }
        />
        {todo.length ? (
          <ul className="divide-y divide-border">
            {todo.map((item) => (
              <PendingRow key={item.projectId} item={item} now={now} canDeploy={i.deployTrigger} />
            ))}
          </ul>
        ) : (
          <EmptyState icon={CheckCircle2} title={snapshot ? "Everything is deployed" : "Not checked yet"}>
            {snapshot ? "Production on every watched project matches its GitHub branch." : "Click “Check now” to compare Vercel with GitHub."}
          </EmptyState>
        )}
      </Card>

      {unknown.length ? (
        <Card>
          <CardHeader title="Couldn't check" description="Fix access for these projects to include them" />
          <ul className="divide-y divide-border">
            {unknown.map((item) => (
              <li key={item.projectId} className="flex items-start gap-3 px-5 py-3">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warn-text" aria-hidden />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-fg">
                    {item.projectName} <span className="font-normal text-muted">· {item.repo}</span>
                  </p>
                  <p className="text-xs text-muted">{item.error}</p>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {current.length ? (
        <Card>
          <CardHeader
            title="Up to date"
            description="Production is on the latest commit of its branch. Redeploy rebuilds that commit."
            action={
              <DeployAllButton
                scope="all"
                projects={deployAll}
                label={`Redeploy all projects (${deployAll.length})`}
                variant="secondary"
              />
            }
          />
          <ul className="divide-y divide-border">
            {current.map((item) => (
              <CurrentRow key={item.projectId} item={item} now={now} canDeploy={i.deployTrigger} />
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}

/** One up-to-date project: wraps on small screens instead of scrolling sideways. */
function CurrentRow({ item, now, canDeploy }: { item: DeployItem; now: number; canDeploy: boolean }) {
  const sha = item.live?.sha ?? item.head?.sha;
  const message = item.head?.message ?? item.live?.message ?? "";
  return (
    <li className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:gap-6">
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <CheckCircle2 className="size-4 shrink-0 text-good-text" aria-label="Up to date" />
          <h3 className="truncate text-sm font-semibold text-fg">{item.projectName}</h3>
          {item.domain ? (
            <a
              href={`https://${item.domain}`}
              target="_blank"
              rel="noreferrer"
              className="hidden min-w-0 truncate text-xs text-muted hover:text-fg hover:underline md:inline"
            >
              {item.domain}
            </a>
          ) : null}
        </div>
        <p className="mt-1 flex min-w-0 items-center gap-1.5 pl-6 text-xs text-muted">
          <span className="shrink-0">{item.repo}</span>
          <span aria-hidden>·</span>
          <GitBranch className="size-3 shrink-0" aria-hidden />
          <span className="shrink-0">{item.branch}</span>
          <span aria-hidden className="hidden sm:inline">·</span>
          {sha ? <code className="hidden shrink-0 font-mono text-subtle sm:inline">{short(sha)}</code> : null}
          <span className="hidden min-w-0 truncate text-fg sm:inline" title={message}>
            {message}
          </span>
        </p>
      </div>
      <div className="flex shrink-0 items-center justify-between gap-3 pl-6 sm:justify-end sm:pl-0">
        <span className="text-xs whitespace-nowrap text-muted" title={item.live ? fmtDateTime(new Date(item.live.createdAt)) : undefined}>
          {item.live ? `Deployed ${timeAgo(new Date(item.live.createdAt), now)}` : "—"}
        </span>
        <div className="flex items-center gap-2">
          {item.dashboardUrl ? (
            <a
              href={item.dashboardUrl}
              target="_blank"
              rel="noreferrer"
              className={buttonClass("ghost", "sm")}
              aria-label={`Open ${item.projectName} in Vercel`}
              title="Open in Vercel"
            >
              <ExternalLink className="size-3.5" />
            </a>
          ) : null}
          {canDeploy && item.head && item.repoId !== null ? (
            <DeployButton
              projectId={item.projectId}
              projectName={item.projectName}
              sha={item.head.sha}
              commitMessage={item.head.message}
              label="Redeploy"
              variant="secondary"
            />
          ) : null}
        </div>
      </div>
    </li>
  );
}

function PendingRow({ item, now, canDeploy }: { item: DeployItem; now: number; canDeploy: boolean }) {
  const count = `${item.pendingCount}${item.pendingApprox && item.pendingCount >= 100 ? "+" : ""}`;
  const shown = item.commits.slice(0, 5);
  const rest = item.commits.slice(5);
  const more = item.pendingCount - item.commits.length;
  return (
    <li className="px-5 py-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-fg">{item.projectName}</h3>
            <StatusPill status={item.status} />
            {item.domain ? <span className="text-xs text-muted">{item.domain}</span> : null}
          </div>
          <p className="mt-0.5 text-xs text-muted">
            {item.repo} · <GitBranch className="inline size-3" aria-hidden /> {item.branch} ·{" "}
            <span className="font-medium text-fg">
              {count} commit{item.pendingCount === 1 ? "" : "s"} not in production
            </span>
            {item.pendingApprox ? " (counted since the last production deploy)" : ""}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {item.compareUrl ? (
            <a href={item.compareUrl} target="_blank" rel="noreferrer" className={buttonClass("secondary", "sm")}>
              Changes <ExternalLink className="size-3" />
            </a>
          ) : null}
          {item.dashboardUrl ? (
            <a href={item.dashboardUrl} target="_blank" rel="noreferrer" className={buttonClass(canDeploy ? "secondary" : "primary", "sm")}>
              Open in Vercel <ExternalLink className="size-3" />
            </a>
          ) : null}
          {canDeploy && item.head && item.status !== "deploying" ? (
            <DeployButton
              projectId={item.projectId}
              projectName={item.projectName}
              sha={item.head.sha}
              commitMessage={item.head.message}
              pendingCount={item.pendingCount}
            />
          ) : null}
        </div>
      </div>

      {item.status === "blocked" || item.status === "failed" || item.status === "deploying" ? (
        <p
          className={cx(
            "mt-3 flex items-start gap-2 rounded-lg px-3 py-2 text-xs",
            item.status === "deploying" ? "bg-surface-2 text-muted" : "bg-bad-soft text-bad-text",
          )}
        >
          <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden />
          <span>
            {item.status === "blocked"
              ? "Vercel blocked the automatic deploy of the latest push (usually because the commit author isn't a member of the Vercel team). Deploy it manually."
              : item.status === "failed"
                ? "The latest production build failed. Check the build logs before deploying again."
                : `A production deploy of ${short(item.attempt?.sha)} is in progress.`}{" "}
            {item.attempt?.inspectorUrl ? (
              <a href={item.attempt.inspectorUrl} target="_blank" rel="noreferrer" className="font-medium underline">
                {item.status === "failed" ? "Build logs" : "Open deployment"}
              </a>
            ) : null}
          </span>
        </p>
      ) : null}

      <dl className="mt-3 grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
        <div className="min-w-0">
          <dt className="text-subtle">Live in production</dt>
          <dd className="truncate text-fg">
            {item.live ? (
              <>
                {item.live.sha ? <code className="font-mono text-muted">{short(item.live.sha)}</code> : null}{" "}
                {item.live.message ?? (item.live.sha ? "" : item.live.source === "cli" ? "Deployed from the CLI" : "Commit unknown")}{" "}
                <span className="text-muted">· {timeAgo(new Date(item.live.createdAt), now)}</span>
              </>
            ) : (
              "Never deployed to production"
            )}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-subtle">Latest on {item.branch}</dt>
          <dd className="truncate text-fg">
            {item.head ? (
              <>
                <code className="font-mono text-muted">{short(item.head.sha)}</code> {item.head.message}{" "}
                <span className="text-muted">
                  · {item.head.author}
                  {item.head.date ? `, ${timeAgo(new Date(item.head.date), now)}` : ""}
                </span>
              </>
            ) : (
              "—"
            )}
          </dd>
        </div>
      </dl>

      {shown.length ? (
        <div className="mt-3 rounded-lg border border-border">
          <CommitList commits={shown} now={now} />
          {rest.length || more > 0 ? (
            <details className="border-t border-border">
              <summary className="cursor-pointer px-3 py-2 text-xs text-muted hover:text-fg">
                {rest.length ? `Show ${rest.length} more` : ""}
                {more > 0 ? `${rest.length ? " · " : ""}${more} older not listed` : ""}
              </summary>
              {rest.length ? <CommitList commits={rest} now={now} /> : null}
            </details>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function CommitList({ commits, now }: { commits: DeployItem["commits"]; now: number }) {
  return (
    <ul className="divide-y divide-border">
      {commits.map((c) => (
        <li key={c.sha} className="flex items-center gap-3 px-3 py-1.5 text-xs">
          <a href={c.url} target="_blank" rel="noreferrer" className="shrink-0 font-mono text-accent-text hover:underline">
            {short(c.sha)}
          </a>
          <span className="min-w-0 flex-1 truncate text-fg" title={c.message}>
            {c.message}
          </span>
          <span className="shrink-0 text-muted">
            {c.author}
            {c.date ? ` · ${timeAgo(new Date(c.date), now)}` : ""}
          </span>
        </li>
      ))}
    </ul>
  );
}

function SetupCard() {
  return (
    <Card>
      <EmptyState icon={Rocket} title="Connect Vercel and GitHub to track deploys">
        <div className="space-y-2 text-left">
          <p>Set these environment variables (in Vercel → Settings → Environment Variables), then redeploy:</p>
          <ul className="list-disc space-y-1 pl-4">
            <li>
              <code>DEPLOYS_VERCEL_TOKEN</code>: a Vercel access token from the account that owns the projects, scoped to its team.
            </li>
            <li>
              <code>DEPLOYS_VERCEL_TEAM</code>: that team&apos;s slug (from vercel.com/&lt;slug&gt;) or ID.
            </li>
            <li>
              <code>DEPLOYS_GITHUB_TOKEN</code>: a fine-grained GitHub token with read-only Contents access to the repositories.
            </li>
            <li>
              <code>DEPLOYS_GITHUB_OWNERS</code>: GitHub owners to watch (default <code>pantech-software</code>).
            </li>
          </ul>
          <p>See README → Deploy tracking.</p>
        </div>
      </EmptyState>
    </Card>
  );
}
