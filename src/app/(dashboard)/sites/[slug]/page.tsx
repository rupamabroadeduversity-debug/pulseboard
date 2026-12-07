import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requestNow } from "@/lib/now";
import { BarChart3, Bot, ExternalLink, FileText, MousePointerClick, Eye, Percent, Hash, Workflow, PenLine } from "lucide-react";
import {
  Badge,
  buttonClass,
  Card,
  CardHeader,
  EmptyState,
  PageSkeleton,
  Skeleton,
  StatTile,
  StatusBadge,
  Table,
  Td,
  Th,
} from "@/components/ui";
import { TrendChart } from "@/components/charts";
import { RunNowButton } from "@/components/actions-ui";
import { KIND_LABEL, ScheduleCell, SourceBadge, isCodex } from "@/components/automation-bits";
import { getSiteBySlug, listAutomations, listBlogPosts, listReports, listRuns } from "@/lib/db/queries";
import { fmtDate, fmtDateTime, fmtDuration, fmtNumber, fmtPct, fmtPosition, timeAgo } from "@/lib/format";

export default function SitePage({ params }: PageProps<"/sites/[slug]">) {
  return (
    <Suspense
      fallback={
        <>
          <Skeleton className="mb-6 h-12 w-72" />
          <PageSkeleton />
        </>
      }
    >
      <SiteContent params={params} />
    </Suspense>
  );
}

async function SiteContent({ params }: { params: Promise<{ slug: string }> }) {
  const now = await requestNow();
  const { slug } = await params;
  const site = await getSiteBySlug(slug);
  if (!site) notFound();

  const [autos, runs, reports, posts] = await Promise.all([
    listAutomations({ siteId: site.id }),
    listRuns({ siteId: site.id, limit: 15 }),
    listReports({ siteId: site.id, limit: 50 }),
    listBlogPosts({ siteId: site.id, limit: 20 }),
  ]);
  const hasBlog = autos.some(({ automation: a }) => a.kind === "blog");
  const measured = reports
    .map((r) => r.report)
    .filter((r) => r.clicks !== null)
    .sort((a, b) => a.reportDate.localeCompare(b.reportDate));
  const latest = measured.at(-1);
  const previous = measured.at(-2);
  const gscUrl = site.gscProperty
    ? `https://search.google.com/search-console?resource_id=${encodeURIComponent(site.gscProperty)}`
    : null;

  const delta = (cur?: number | null, prev?: number | null, lowerIsBetter = false) => {
    if (cur == null || prev == null) return undefined;
    const diff = cur - prev;
    if (diff === 0) return "No change vs previous report";
    const better = lowerIsBetter ? diff < 0 : diff > 0;
    return (
      <span className={better ? "text-good-text" : "text-bad-text"}>
        {diff > 0 ? "▲" : "▼"} {Math.abs(Math.round(diff * 10) / 10).toLocaleString("en-US")} vs previous report
      </span>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="mb-1 text-xs font-medium text-muted">Site</div>
          <h1 className="text-xl font-semibold tracking-tight text-fg sm:text-2xl">{site.name}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-3 text-sm text-muted">
            {site.domain ? (
              <a href={`https://${site.domain}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-fg">
                {site.domain} <ExternalLink className="size-3" />
              </a>
            ) : null}
            {gscUrl ? (
              <a href={gscUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-fg">
                Search Console <ExternalLink className="size-3" />
              </a>
            ) : null}
            {site.driveFolderId ? (
              <a
                href={`https://drive.google.com/drive/folders/${site.driveFolderId}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 hover:text-fg"
              >
                Drive folder <ExternalLink className="size-3" />
              </a>
            ) : null}
          </div>
        </div>
        <div className="flex gap-2">
          <Link href="/settings#sites" className={buttonClass("secondary")}>
            Edit site
          </Link>
          <Link href={`/agents?site=${site.slug}`} className={buttonClass("primary")}>
            <Bot className="size-4" /> Ask about {site.name}
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatTile label="Clicks" icon={MousePointerClick} value={<span className="tabular">{fmtNumber(latest?.clicks)}</span>} sub={delta(latest?.clicks, previous?.clicks) ?? (latest ? `Report ${fmtDate(latest.reportDate)}` : "No metrics yet")} />
        <StatTile label="Impressions" icon={Eye} value={<span className="tabular">{fmtNumber(latest?.impressions)}</span>} sub={delta(latest?.impressions, previous?.impressions)} />
        <StatTile label="CTR" icon={Percent} value={<span className="tabular">{fmtPct(latest?.ctr)}</span>} sub={latest?.periodStart ? `${fmtDate(latest.periodStart)} – ${fmtDate(latest.periodEnd)}` : undefined} />
        <StatTile label="Avg. position" icon={Hash} value={<span className="tabular">{fmtPosition(latest?.position)}</span>} sub={delta(latest?.position, previous?.position, true)} />
      </div>

      {measured.length >= 2 ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader title="Clicks per report" description="Each point is one GSC report's current period" />
            <div className="px-5 py-4">
              <TrendChart label={`Clicks per GSC report for ${site.name}`} points={measured.map((r) => ({ x: r.reportDate, y: r.clicks ?? 0 }))} />
            </div>
          </Card>
          <Card>
            <CardHeader title="Impressions per report" description="Each point is one GSC report's current period" />
            <div className="px-5 py-4">
              <TrendChart
                label={`Impressions per GSC report for ${site.name}`}
                points={measured.filter((r) => r.impressions !== null).map((r) => ({ x: r.reportDate, y: r.impressions ?? 0 }))}
              />
            </div>
          </Card>
        </div>
      ) : (
        <Card>
          <EmptyState icon={BarChart3} title="Trend charts appear once two reports have metrics">
            Metrics are filled automatically when a report is synced from Drive (with Claude configured), posted to
            <code> /api/v1/reports</code>, or entered by hand on the GSC reports page.
          </EmptyState>
        </Card>
      )}

      <Card>
        <CardHeader title="Automations" description="Last reported status for each automation on this site" />
        {autos.length ? (
          <Table>
            <thead>
              <tr>
                <Th>Automation</Th>
                <Th>Type</Th>
                <Th>Schedule</Th>
                <Th>Status</Th>
                <Th>Last run</Th>
                <Th className="text-right">Actions</Th>
              </tr>
            </thead>
            <tbody>
              {autos.map(({ automation: a }) => (
                <tr key={a.id} className="hover:bg-surface-2">
                  <Td>
                    <Link href={`/automations/${a.id}`} className="font-medium hover:underline">
                      {a.name}
                    </Link>
                    <span className="ml-2 inline-flex gap-1.5 align-middle">
                      <SourceBadge automation={a} />
                      {!a.enabled && <Badge>Disabled</Badge>}
                    </span>
                  </Td>
                  <Td className="whitespace-nowrap text-xs text-muted">{KIND_LABEL[a.kind]}</Td>
                  <Td>
                    <ScheduleCell automation={a} now={now} />
                  </Td>
                  <Td>
                    <StatusBadge status={a.lastStatus} />
                  </Td>
                  <Td className="text-muted">{timeAgo(a.lastRunAt, now)}</Td>
                  <Td className="text-right">
                    {isCodex(a) && !a.triggerUrl ? (
                      <span className="whitespace-nowrap text-xs text-subtle">Scheduled in Codex</span>
                    ) : (
                      <RunNowButton id={a.id} disabled={!a.triggerUrl || !a.enabled} />
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <EmptyState icon={Workflow} title="No automations for this site" />
        )}
      </Card>

      {hasBlog ? (
        <Card>
          <CardHeader
            title="Blog posts"
            description="Articles and drafts created by this site's blog automation, newest first"
          />
          {posts.length ? (
            <Table>
              <thead>
                <tr>
                  <Th>Post</Th>
                  <Th>Route</Th>
                  <Th>Created by</Th>
                  <Th className="text-right">Created</Th>
                </tr>
              </thead>
              <tbody>
                {posts.map((p) => (
                  <tr key={p.run.id} className="hover:bg-surface-2">
                    <Td className="max-w-md">
                      <Link href={`/runs/${p.run.id}`} className="font-medium hover:underline">
                        {p.title}
                      </Link>
                      {p.category ? <div className="text-[11px] text-subtle">{p.category}</div> : null}
                    </Td>
                    <Td className="font-mono text-xs text-muted">{p.route ?? "—"}</Td>
                    <Td className="whitespace-nowrap text-muted">{p.automationName}</Td>
                    <Td className="whitespace-nowrap text-right text-muted">
                      <span title={fmtDateTime(p.run.startedAt)}>{fmtDate(p.run.startedAt)}</span>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <EmptyState icon={PenLine} title="No posts yet">
              Posts appear here after the blog automation’s next run.
            </EmptyState>
          )}
        </Card>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader title="Recent runs" />
          {runs.length ? (
            <ul className="divide-y divide-border">
              {runs.map(({ run, automationName }) => (
                <li key={run.id}>
                  <Link href={`/runs/${run.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-surface-2">
                    <StatusBadge status={run.status} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-fg">{automationName}</p>
                      <p className="truncate text-xs text-muted">{run.summary || "No summary"}</p>
                    </div>
                    <div className="shrink-0 text-right text-xs text-muted">
                      <div>{timeAgo(run.createdAt, now)}</div>
                      <div className="tabular">{fmtDuration(run.durationMs)}</div>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={Workflow} title="No runs reported yet" />
          )}
        </Card>

        <Card>
          <CardHeader
            title="GSC reports"
            action={
              <Link href={`/reports?site=${site.slug}`} className={buttonClass("ghost", "sm")}>
                All reports
              </Link>
            }
          />
          {reports.length ? (
            <ul className="divide-y divide-border">
              {reports.slice(0, 8).map(({ report: r }) => (
                <li key={r.id} className="px-5 py-3">
                  <a href={r.docUrl} target="_blank" rel="noreferrer" className="group flex items-start gap-3">
                    <FileText className="mt-0.5 size-4 shrink-0 text-accent-text" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-fg group-hover:underline">{fmtDate(r.reportDate)}</p>
                      <p className="line-clamp-2 text-xs text-muted">{r.summary || r.title}</p>
                    </div>
                    {r.clicks !== null ? (
                      <span className="tabular shrink-0 text-xs text-muted">
                        {fmtNumber(r.clicks)} clicks
                      </span>
                    ) : null}
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={FileText} title="No GSC reports yet" />
          )}
        </Card>
      </div>

      {site.notes ? (
        <Card className="px-5 py-4">
          <h2 className="mb-1 text-sm font-semibold text-fg">Notes</h2>
          <p className="whitespace-pre-wrap text-sm text-muted">{site.notes}</p>
        </Card>
      ) : null}
    </div>
  );
}
