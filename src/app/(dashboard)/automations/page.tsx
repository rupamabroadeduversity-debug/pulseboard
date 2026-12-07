import { Suspense } from "react";
import Link from "next/link";
import { requestNow } from "@/lib/now";
import { Workflow } from "lucide-react";
import {
  Badge,
  Card,
  CardHeader,
  EmptyState,
  PageHeader,
  PageSkeleton,
  StatusBadge,
  Table,
  Td,
  Th,
} from "@/components/ui";
import { RunNowButton, SyncCodexButton } from "@/components/actions-ui";
import { KIND_LABEL, ScheduleCell, SourceBadge, isCodex } from "@/components/automation-bits";
import { listAutomations, listRuns, runsByDay } from "@/lib/db/queries";
import { fmtDuration, timeAgo } from "@/lib/format";
import { RunsChart } from "@/components/charts";

export const metadata = { title: "Automations" };

export default function AutomationsPage() {
  return (
    <>
      <PageHeader
        title="Automations"
        description="Blog and GSC report automations across all sites, including those scheduled in Codex, with their latest status and run history."
        actions={<SyncCodexButton />}
      />
      <Suspense fallback={<PageSkeleton />}>
        <Content />
      </Suspense>
    </>
  );
}

async function Content() {
  const now = await requestNow();
  const [autos, runs, daily] = await Promise.all([listAutomations(), listRuns({ limit: 50 }), runsByDay(30)]);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader
          title="All automations"
          description="Add, edit and configure triggers in Settings"
          action={
            <Link href="/settings#automations" className="text-xs text-accent-text hover:underline">
              Manage
            </Link>
          }
        />
        {autos.length ? (
          <Table>
            <thead>
              <tr>
                <Th>Automation</Th>
                <Th>Site</Th>
                <Th>Type</Th>
                <Th>Schedule</Th>
                <Th>Status</Th>
                <Th>Last run</Th>
                <Th className="text-right">Actions</Th>
              </tr>
            </thead>
            <tbody>
              {autos.map(({ automation: a, site }) => (
                <tr key={a.id} className="hover:bg-surface-2">
                  <Td>
                    <Link href={`/automations/${a.id}`} className="font-medium hover:underline">
                      {a.name}
                    </Link>
                    <div className="mt-0.5 flex items-center gap-1.5">
                      <span className="font-mono text-[11px] text-subtle">{a.key}</span>
                      <SourceBadge automation={a} />
                    </div>
                  </Td>
                  <Td>
                    <Link href={`/sites/${site.slug}`} className="text-muted hover:text-fg">
                      {site.name}
                    </Link>
                  </Td>
                  <Td className="whitespace-nowrap text-xs text-muted">{KIND_LABEL[a.kind]}</Td>
                  <Td>
                    <ScheduleCell automation={a} now={now} />
                  </Td>
                  <Td>
                    <div className="flex items-center gap-1.5">
                      <StatusBadge status={a.lastStatus} />
                      {!a.enabled && <Badge>Disabled</Badge>}
                    </div>
                  </Td>
                  <Td className="whitespace-nowrap text-muted">{timeAgo(a.lastRunAt, now)}</Td>
                  <Td className="text-right">
                    {isCodex(a) && !a.triggerUrl ? (
                      <span className="whitespace-nowrap text-xs text-subtle">Scheduled in Codex</span>
                    ) : (
                      <RunNowButton id={a.id} name={a.name} disabled={!a.triggerUrl || !a.enabled} />
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <EmptyState icon={Workflow} title="No automations configured" />
        )}
      </Card>

      {daily.some((d) => d.success + d.failed + d.other > 0) ? (
        <Card>
          <CardHeader title="Runs per day" description="Last 30 days, all sites (UTC)" />
          <div className="px-5 py-4">
            <RunsChart data={daily} />
          </div>
        </Card>
      ) : null}

      <Card>
        <CardHeader title="Run history" description="Latest 50 runs" />
        {runs.length ? (
          <Table>
            <thead>
              <tr>
                <Th>#</Th>
                <Th>Automation</Th>
                <Th>Site</Th>
                <Th>Status</Th>
                <Th>Source</Th>
                <Th>Summary</Th>
                <Th className="text-right">Duration</Th>
                <Th className="text-right">When</Th>
              </tr>
            </thead>
            <tbody>
              {runs.map(({ run, automationName, siteName }) => (
                <tr key={run.id} className="hover:bg-surface-2">
                  <Td className="tabular text-muted">
                    <Link href={`/runs/${run.id}`} className="hover:underline">
                      {run.id}
                    </Link>
                  </Td>
                  <Td>
                    <Link href={`/runs/${run.id}`} className="font-medium hover:underline">
                      {automationName}
                    </Link>
                  </Td>
                  <Td className="text-muted">{siteName}</Td>
                  <Td>
                    <StatusBadge status={run.status} />
                  </Td>
                  <Td className="text-xs text-muted">{run.source}</Td>
                  <Td className="max-w-xs truncate text-muted">{run.summary || "—"}</Td>
                  <Td className="tabular whitespace-nowrap text-right text-muted">{fmtDuration(run.durationMs)}</Td>
                  <Td className="whitespace-nowrap text-right text-muted">{timeAgo(run.createdAt, now)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <EmptyState icon={Workflow} title="No runs yet">
            Report runs from your automations with <code>POST /api/v1/runs</code>, or configure a trigger URL and use
            “Run now”.
          </EmptyState>
        )}
      </Card>
    </div>
  );
}
