import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requestNow } from "@/lib/now";
import { Bot, Workflow } from "lucide-react";
import {
  Badge,
  buttonClass,
  Card,
  CardHeader,
  EmptyState,
  PageSkeleton,
  StatTile,
  StatusBadge,
  Table,
  Td,
  Th,
} from "@/components/ui";
import { RunNowButton, SyncCodexButton } from "@/components/actions-ui";
import { SourceBadge, isCodex } from "@/components/automation-bits";
import { nextRun } from "@/lib/schedule";
import { getAutomation, listRuns } from "@/lib/db/queries";
import { fmtDateTime, fmtDuration, fmtPct, timeAgo, timeUntil } from "@/lib/format";

export default function AutomationPage({ params }: PageProps<"/automations/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content params={params} />
    </Suspense>
  );
}

async function Content({ params }: { params: Promise<{ id: string }> }) {
  const now = await requestNow();
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const row = await getAutomation(id);
  if (!row) notFound();
  const { automation: a, site } = row;
  const runs = await listRuns({ automationId: a.id, limit: 100 });
  const finished = runs.filter((r) => ["success", "failed", "warning"].includes(r.run.status));
  const successRate = finished.length ? finished.filter((r) => r.run.status === "success").length / finished.length : null;
  const durations = runs.map((r) => r.run.durationMs).filter((d): d is number => d !== null);
  const next = a.enabled ? nextRun(a.scheduleRule, now) : null;
  const codex = isCodex(a);
  const avg = durations.length ? durations.reduce((s, d) => s + d, 0) / durations.length : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="mb-1 text-xs font-medium text-muted">
            <Link href={`/sites/${site.slug}`} className="hover:text-fg">
              {site.name}
            </Link>{" "}
            / Automation
          </div>
          <h1 className="flex items-center gap-3 text-xl font-semibold tracking-tight text-fg sm:text-2xl">
            {a.name} <StatusBadge status={a.lastStatus} />
            <SourceBadge automation={a} />
            {!a.enabled && <Badge>{codex ? "Paused in Codex" : "Disabled"}</Badge>}
          </h1>
          <p className="mt-1 text-sm text-muted">{a.description || "No description"}</p>
        </div>
        <div className="flex gap-2">
          {codex && !a.triggerUrl ? <SyncCodexButton /> : <RunNowButton id={a.id} size="md" disabled={!a.triggerUrl || !a.enabled} />}
          <Link
            href={`/agents?site=${site.slug}&prompt=${encodeURIComponent(`Review the recent runs of "${a.name}" and tell me if anything needs attention.`)}`}
            className={buttonClass("primary")}
          >
            <Bot className="size-4" /> Ask agent
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatTile label="Last run" value={timeAgo(a.lastRunAt, now)} sub={fmtDateTime(a.lastRunAt)} />
        <StatTile label="Success rate" value={<span className="tabular">{fmtPct(successRate, 0)}</span>} sub={`${finished.length} finished runs`} />
        <StatTile label="Avg. duration" value={<span className="tabular">{fmtDuration(avg === null ? null : Math.round(avg))}</span>} />
        <StatTile
          label="Schedule"
          value={<span className="text-base">{a.schedule || "Not set"}</span>}
          sub={next ? `Next ${timeUntil(next, now)} · ${fmtDateTime(next)}` : <span className="font-mono">{a.key}</span>}
        />
      </div>

      <Card>
        <CardHeader title="Runs" description="Newest first" />
        {runs.length ? (
          <Table>
            <thead>
              <tr>
                <Th>#</Th>
                <Th>Status</Th>
                <Th>Source</Th>
                <Th>Summary</Th>
                <Th>Started</Th>
                <Th className="text-right">Duration</Th>
              </tr>
            </thead>
            <tbody>
              {runs.map(({ run }) => (
                <tr key={run.id} className="hover:bg-surface-2">
                  <Td className="tabular">
                    <Link href={`/runs/${run.id}`} className="font-medium hover:underline">
                      {run.id}
                    </Link>
                  </Td>
                  <Td>
                    <StatusBadge status={run.status} />
                  </Td>
                  <Td className="text-xs text-muted">{run.source}</Td>
                  <Td className="max-w-md truncate text-muted">{run.summary || "—"}</Td>
                  <Td className="whitespace-nowrap text-muted">{fmtDateTime(run.startedAt ?? run.createdAt)}</Td>
                  <Td className="tabular whitespace-nowrap text-right text-muted">{fmtDuration(run.durationMs)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <EmptyState icon={Workflow} title="No runs yet">
            {codex ? (
              "Runs appear here automatically after Codex runs this automation."
            ) : (
              <>
            Report runs with <code>{`{"site":"${site.slug}","automation":"${a.key}","status":"success"}`}</code> to{" "}
            <code>POST /api/v1/runs</code>.
              </>
            )}
          </EmptyState>
        )}
      </Card>
    </div>
  );
}
