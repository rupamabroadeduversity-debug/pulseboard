import { Suspense } from "react";
import Link from "next/link";
import { requestNow } from "@/lib/now";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Bot,
  CalendarClock,
  ExternalLink,
  FileText,
  Globe,
  History,
  Workflow,
} from "lucide-react";
import {
  Badge,
  buttonClass,
  Card,
  CardHeader,
  EmptyState,
  PageHeader,
  PageSkeleton,
  StatTile,
  StatusBadge,
  Table,
  Td,
  Th,
} from "@/components/ui";
import { RunsChart } from "@/components/charts";
import { SyncCodexButton } from "@/components/actions-ui";
import { DriveSyncSlot } from "@/components/drive-sync";
import { PendingDeploysCard } from "@/components/deploys-card";
import { KIND_LABEL, SourceBadge, isCodex } from "@/components/automation-bits";
import { missedRun, nextRun } from "@/lib/schedule";
import { getOverview, listAudit, listRuns, runsByDay } from "@/lib/db/queries";
import {
  daysSince,
  fmtDate,
  fmtDateTime,
  fmtDuration,
  fmtNumber,
  fmtPct,
  fmtPosition,
  timeAgo,
  timeUntil,
} from "@/lib/format";

export const metadata = { title: "Overview" };

export default function OverviewPage() {
  return (
    <>
      <PageHeader
        title="Overview"
        description="Every site's blog and Search Console automations, GSC reports and agent activity in one place."
        actions={
          <>
            <SyncCodexButton />
            <DriveSyncSlot />
            <Link href="/agents" className={buttonClass("primary")}>
              <Bot className="size-4" /> Ask Claude or Codex
            </Link>
          </>
        }
      />
      <Suspense fallback={<PageSkeleton />}>
        <OverviewContent />
      </Suspense>
    </>
  );
}

async function OverviewContent() {
  const now = await requestNow();
  const [o, daily, recent, activity] = await Promise.all([
    getOverview(),
    runsByDay(14),
    listRuns({ limit: 8 }),
    listAudit(8),
  ]);

  const healthy = o.automations.filter(
    (a) => a.automation.lastStatus === "success",
  ).length;
  const neverReported = o.automations.filter((a) => !a.automation.lastStatus);
  const reportAge = daysSince(o.latestReportDate, now);
  const failingIds = new Set(o.failing.map((f) => f.automation.id));
  const missed = o.automations
    .filter(({ automation: a }) => a.enabled && !failingIds.has(a.id))
    .map((x) => ({
      ...x,
      due: missedRun(x.automation.scheduleRule, x.automation.lastRunAt, now),
    }))
    .filter((x) => x.due !== null);
  const upcoming = o.automations
    .filter(({ automation: a }) => a.enabled && a.scheduleRule)
    .map((x) => ({ ...x, next: nextRun(x.automation.scheduleRule, now)! }))
    .filter((x) => x.next)
    .sort((a, b) => a.next.getTime() - b.next.getTime());
  const staleSites = o.sites.filter((s) => {
    const r = o.latestReports.get(s.id);
    const age = daysSince(r?.reportDate, now);
    return age === null || age > 16;
  });

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatTile
          label="Sites tracked"
          value={o.sites.length}
          icon={Globe}
          sub={
            o.sites
              .map((s) => s.domain)
              .filter(Boolean)
              .join(" · ") || "Add sites in Settings"
          }
        />
        <StatTile
          label="Automations healthy"
          value={
            <span className="tabular">
              {healthy}
              <span className="text-base font-normal text-muted">
                {" "}
                / {o.automations.length}
              </span>
            </span>
          }
          icon={Workflow}
          sub={
            o.failing.length
              ? `${o.failing.length} failing`
              : neverReported.length
                ? `${neverReported.length} not reporting yet`
                : "All reporting"
          }
        />
        <StatTile
          label="Runs, last 7 days"
          value={<span className="tabular">{fmtNumber(o.runs7)}</span>}
          icon={Activity}
          sub={
            o.successRate7 !== null
              ? `${fmtPct(o.successRate7, 0)} success · ${o.failed7} failed`
              : "No runs reported yet"
          }
        />
        <StatTile
          label="Latest GSC report"
          value={o.latestReportDate ? fmtDate(o.latestReportDate) : "—"}
          icon={CalendarClock}
          sub={reportAge !== null ? `${reportAge} days ago` : "No reports yet"}
        />
      </div>

      <PendingDeploysCard />

      <div className="grid gap-6 xl:grid-cols-5">
        {(o.failing.length > 0 ||
          missed.length > 0 ||
          staleSites.length > 0 ||
          neverReported.length > 0) && (
          <Card className={upcoming.length ? "xl:col-span-3" : "xl:col-span-5"}>
            <CardHeader
              title="Needs attention"
              description="Failures, missed schedules, stale reports and silent automations"
            />
            <ul className="divide-y divide-border">
              {o.failing.map(({ automation: a, site }) => (
                <AttentionRow
                  key={`f${a.id}`}
                  tone="bad"
                  title={`${a.name} failed on ${site.name}`}
                  detail={`Last run ${timeAgo(a.lastRunAt, now)}`}
                  href={`/automations/${a.id}`}
                />
              ))}
              {missed.map(({ automation: a, site, due }) => (
                <AttentionRow
                  key={`m${a.id}`}
                  tone="bad"
                  title={`${a.name} on ${site.name} missed its ${fmtDateTime(due)} run`}
                  detail={`${a.schedule} · last run ${timeAgo(a.lastRunAt, now)}${isCodex(a) ? " · check that Codex was open" : ""}`}
                  href={`/automations/${a.id}`}
                />
              ))}
              {staleSites.map((s) => {
                const r = o.latestReports.get(s.id);
                return (
                  <AttentionRow
                    key={`s${s.id}`}
                    tone="warn"
                    title={`GSC report for ${s.name} is ${r ? `${daysSince(r.reportDate, now)} days old` : "missing"}`}
                    detail="Reports are expected at least every two weeks"
                    href={`/sites/${s.slug}`}
                  />
                );
              })}
              {neverReported.map(({ automation: a, site }) => (
                <AttentionRow
                  key={`n${a.id}`}
                  tone="muted"
                  title={`${a.name} on ${site.name} hasn't reported a run yet`}
                  detail={
                    isCodex(a)
                      ? "Waiting for its first scheduled run in Codex"
                      : "Point the automation at POST /api/v1/runs (see Settings → Integration)"
                  }
                  href={
                    isCodex(a)
                      ? `/automations/${a.id}`
                      : "/settings#integration"
                  }
                />
              ))}
            </ul>
          </Card>
        )}
        {upcoming.length > 0 && (
          <Card className="xl:col-span-2">
            <CardHeader
              title="Up next"
              description="Scheduled runs, in your display time zone"
            />
            <ul className="divide-y divide-border">
              {upcoming.slice(0, 6).map(({ automation: a, site, next }) => (
                <li key={a.id}>
                  <Link
                    href={`/automations/${a.id}`}
                    className="flex items-center gap-3 px-5 py-2.5 hover:bg-surface-2"
                  >
                    <CalendarClock
                      className="size-4 shrink-0 text-subtle"
                      aria-hidden
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-fg">
                        {a.name}
                      </p>
                      <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted">
                        <span className="truncate">
                          {site.name} · {KIND_LABEL[a.kind]}
                        </span>
                        <span className="shrink-0">
                          <SourceBadge automation={a} />
                        </span>
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-sm text-fg">{timeUntil(next, now)}</p>
                      <p className="text-[11px] text-subtle">
                        {fmtDateTime(next)}
                      </p>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {o.sites.map((s) => {
          const latest = o.latestReports.get(s.id);
          const m = o.measured.get(s.id);
          const autos = o.automations.filter((a) => a.site.id === s.id);
          return (
            <Card key={s.id} className="flex flex-col">
              <div className="flex items-start justify-between gap-3 px-5 pt-4">
                <div className="min-w-0">
                  <Link
                    href={`/sites/${s.slug}`}
                    className="text-sm font-semibold text-fg hover:underline"
                  >
                    {s.name}
                  </Link>
                  {s.domain ? (
                    <a
                      href={`https://${s.domain}`}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-0.5 flex items-center gap-1 text-xs text-muted hover:text-fg"
                    >
                      {s.domain} <ExternalLink className="size-3" />
                    </a>
                  ) : null}
                </div>
                <Link
                  href={`/sites/${s.slug}`}
                  className={buttonClass("ghost", "sm")}
                  aria-label={`Open ${s.name}`}
                >
                  <ArrowUpRight className="size-4" />
                </Link>
              </div>

              <dl className="mx-5 mt-4 grid grid-cols-4 gap-2 rounded-lg bg-surface-2 px-3 py-2.5">
                {[
                  ["Clicks", fmtNumber(m?.clicks)],
                  ["Impr.", fmtNumber(m?.impressions, { compact: true })],
                  ["CTR", fmtPct(m?.ctr)],
                  ["Pos.", fmtPosition(m?.position)],
                ].map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-[11px] text-muted">{k}</dt>
                    <dd className="tabular text-sm font-semibold text-fg">
                      {v}
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="mx-5 mt-1.5 text-[11px] text-subtle">
                {m
                  ? `GSC ${fmtDate(m.periodStart)} – ${fmtDate(m.periodEnd)}`
                  : "No metrics extracted yet"}
              </p>

              <ul className="mt-3 space-y-1.5 px-5">
                {autos.map(({ automation: a }) => (
                  <li
                    key={a.id}
                    className="flex items-center justify-between gap-2 text-sm"
                  >
                    <Link
                      href={`/automations/${a.id}`}
                      className="truncate text-fg hover:underline"
                    >
                      {a.name}
                    </Link>
                    <StatusBadge status={a.lastStatus} />
                  </li>
                ))}
                {!autos.length && (
                  <li className="text-xs text-muted">
                    No automations configured
                  </li>
                )}
              </ul>

              <div className="mt-auto flex items-center justify-between gap-2 border-t border-border px-5 py-3 mt-4">
                {latest ? (
                  <a
                    href={latest.docUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="flex min-w-0 items-center gap-1.5 text-xs text-accent-text hover:underline"
                  >
                    <FileText className="size-3.5 shrink-0" />
                    <span className="truncate">
                      Report · {fmtDate(latest.reportDate)}
                    </span>
                  </a>
                ) : (
                  <span className="text-xs text-muted">No GSC report yet</span>
                )}
                <Link
                  href={`/agents?site=${s.slug}`}
                  className="shrink-0 text-xs text-muted hover:text-fg"
                >
                  Ask agent →
                </Link>
              </div>
            </Card>
          );
        })}
      </div>

      <div className="grid gap-6 xl:grid-cols-5">
        <Card className="xl:col-span-3">
          <CardHeader
            title="Automation runs"
            description="Runs reported per day across all sites, last 14 days (UTC)"
          />
          <div className="px-5 py-4">
            {daily.some((d) => d.success + d.failed + d.other > 0) ? (
              <RunsChart data={daily} />
            ) : (
              <EmptyState
                icon={Activity}
                title="No runs reported in the last 14 days"
              >
                Your automations report here by calling{" "}
                <code>POST /api/v1/runs</code>. Setup details are in Settings →
                Integration.
              </EmptyState>
            )}
          </div>
        </Card>

        <Card className="xl:col-span-2">
          <CardHeader
            title="Activity"
            description="Dashboard actions and agent commands"
          />
          {activity.length ? (
            <ul className="divide-y divide-border">
              {activity.map((e) => (
                <li key={e.id} className="flex items-start gap-3 px-5 py-2.5">
                  <History
                    className="mt-0.5 size-3.5 shrink-0 text-subtle"
                    aria-hidden
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-fg">
                      <span className="font-medium">{e.action}</span>
                      {e.target ? (
                        <span className="text-muted"> · {e.target}</span>
                      ) : null}
                    </p>
                    {e.detail ? (
                      <p className="truncate text-xs text-muted">{e.detail}</p>
                    ) : null}
                  </div>
                  <span className="shrink-0 text-xs text-subtle">
                    {timeAgo(e.createdAt, now)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={History} title="No activity yet" />
          )}
        </Card>
      </div>

      <Card>
        <CardHeader
          title="Recent runs"
          action={
            <Link href="/automations" className={buttonClass("ghost", "sm")}>
              View all
            </Link>
          }
        />
        {recent.length ? (
          <Table>
            <thead>
              <tr>
                <Th>Automation</Th>
                <Th>Site</Th>
                <Th>Status</Th>
                <Th>Summary</Th>
                <Th className="text-right">Duration</Th>
                <Th className="text-right">When</Th>
              </tr>
            </thead>
            <tbody>
              {recent.map(({ run, automationName, siteName }) => (
                <tr key={run.id} className="hover:bg-surface-2">
                  <Td>
                    <Link
                      href={`/runs/${run.id}`}
                      className="font-medium hover:underline"
                    >
                      {automationName}
                    </Link>
                  </Td>
                  <Td className="text-muted">{siteName}</Td>
                  <Td>
                    <StatusBadge status={run.status} />
                  </Td>
                  <Td className="max-w-xs truncate text-muted">
                    {run.summary || "—"}
                  </Td>
                  <Td className="tabular text-right text-muted">
                    {fmtDuration(run.durationMs)}
                  </Td>
                  <Td className="whitespace-nowrap text-right text-muted">
                    {timeAgo(run.createdAt, now)}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <EmptyState icon={Workflow} title="No runs yet">
            Once your blog and GSC automations report in, every run shows up here
            with its status and log.
          </EmptyState>
        )}
      </Card>
    </div>
  );
}

function AttentionRow({
  tone,
  title,
  detail,
  href,
}: {
  tone: "bad" | "warn" | "muted";
  title: string;
  detail: string;
  href: string;
}) {
  const color =
    tone === "bad"
      ? "text-bad-text"
      : tone === "warn"
        ? "text-warn-text"
        : "text-subtle";
  return (
    <li>
      <Link
        href={href}
        className="flex items-center gap-3 px-5 py-3 hover:bg-surface-2"
      >
        <AlertTriangle className={`size-4 shrink-0 ${color}`} aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-fg">{title}</p>
          <p className="truncate text-xs text-muted">{detail}</p>
        </div>
        <Badge>
          {tone === "bad" ? "Failure" : tone === "warn" ? "Stale" : "Setup"}
        </Badge>
      </Link>
    </li>
  );
}
