import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Bot, ExternalLink, FileText, PenLine } from "lucide-react";
import { buttonClass, Card, CardHeader, PageSkeleton, StatusBadge } from "@/components/ui";
import { getRun } from "@/lib/db/queries";
import { fmtDateTime, fmtDuration } from "@/lib/format";

export default function RunPage({ params }: PageProps<"/runs/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content params={params} />
    </Suspense>
  );
}

async function Content({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const row = await getRun(id);
  if (!row) notFound();
  const { run } = row;
  let metrics: Record<string, unknown> = {};
  try {
    metrics = JSON.parse(run.metrics || "{}");
  } catch {}
  const str = (k: string) => (typeof metrics[k] === "string" ? (metrics[k] as string) : null);
  const reportDoc = str("reportDoc");
  const postTitle = str("postTitle");
  const postRoute = str("postRoute");
  // Known descriptive fields get their own panel; the rest are shown as metric tiles.
  const HIDDEN = new Set(["reportDoc", "postTitle", "postRoute", "postSlug", "codexThread", "category", "publishedAt", "trigger"]);
  const entries = Object.entries(metrics).filter(([k]) => !HIDDEN.has(k));

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="mb-1 text-xs font-medium text-muted">
            <Link href={`/sites/${row.siteSlug}`} className="hover:text-fg">
              {row.siteName}
            </Link>{" "}
            /{" "}
            <Link href={`/automations/${run.automationId}`} className="hover:text-fg">
              {row.automationName}
            </Link>
          </div>
          <h1 className="flex items-center gap-3 text-xl font-semibold tracking-tight text-fg sm:text-2xl">
            Run #{run.id} <StatusBadge status={run.status} />
          </h1>
          {run.summary ? <p className="mt-1 max-w-3xl text-sm text-muted">{run.summary}</p> : null}
        </div>
        <Link
          href={`/agents?site=${row.siteSlug}&prompt=${encodeURIComponent(
            run.status === "failed"
              ? `Run #${run.id} of "${row.automationName}" failed. Read its log, explain the cause and how to fix it.`
              : `Summarise run #${run.id} of "${row.automationName}".`,
          )}`}
          className={buttonClass("primary")}
        >
          <Bot className="size-4" /> {run.status === "failed" ? "Diagnose with agent" : "Explain with agent"}
        </Link>
      </div>

      <Card>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 px-5 py-4 text-sm lg:grid-cols-5">
          {[
            ["Started", fmtDateTime(run.startedAt)],
            ["Finished", fmtDateTime(run.finishedAt)],
            ["Duration", fmtDuration(run.durationMs)],
            ["Source", str("trigger") === "manual" ? `${run.source} · manual` : run.source],
            ["Run ID", run.externalId ?? "—"],
          ].map(([k, v]) => (
            <div key={k} className="min-w-0">
              <dt className="text-xs text-muted">{k}</dt>
              <dd className="mt-0.5 truncate font-medium text-fg" title={String(v)}>
                {v}
              </dd>
            </div>
          ))}
        </dl>
      </Card>

      {postTitle || reportDoc ? (
        <Card className="px-5 py-4">
          {postTitle ? (
            <div className="flex items-start gap-3">
              <PenLine className="mt-0.5 size-4 shrink-0 text-accent-text" aria-hidden />
              <div className="min-w-0">
                <p className="text-xs text-muted">Blog post</p>
                <p className="font-medium text-fg">{postTitle}</p>
                <p className="mt-0.5 font-mono text-xs text-muted">
                  {[postRoute, str("category"), str("publishedAt")].filter(Boolean).join(" · ")}
                </p>
              </div>
            </div>
          ) : null}
          {reportDoc ? (
            <a
              href={reportDoc}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-3 text-sm font-medium text-accent-text hover:underline"
            >
              <FileText className="size-4 shrink-0" aria-hidden />
              Open the GSC report in Google Docs
              <ExternalLink className="size-3.5" aria-hidden />
            </a>
          ) : null}
        </Card>
      ) : null}

      {entries.length ? (
        <Card>
          <CardHeader title="Metrics" description="Reported by the automation" />
          <dl className="grid grid-cols-2 gap-4 px-5 py-4 sm:grid-cols-3 lg:grid-cols-6">
            {entries.map(([k, v]) => (
              <div key={k}>
                <dt className="truncate text-xs text-muted">{k}</dt>
                <dd className="tabular mt-0.5 text-lg font-semibold text-fg">{String(v)}</dd>
              </div>
            ))}
          </dl>
        </Card>
      ) : null}

      <Card>
        <CardHeader
          title={run.source === "codex" ? "Codex report" : "Log"}
          description={
            run.source === "codex"
              ? "Codex's final message for this run"
              : run.log
                ? `${run.log.split("\n").length.toLocaleString()} lines`
                : undefined
          }
        />
        {run.log && run.source === "codex" ? (
          <div className="prose-agent max-w-4xl px-5 py-4 text-fg">
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              components={{
                a: ({ href, children }) => (
                  <a href={href} target="_blank" rel="noreferrer noopener">
                    {children}
                  </a>
                ),
              }}
            >
              {run.log}
            </ReactMarkdown>
          </div>
        ) : run.log ? (
          <pre className="max-h-[600px] overflow-auto bg-surface-2 px-5 py-4 font-mono text-xs leading-relaxed text-fg">
            {run.log}
          </pre>
        ) : (
          <p className="px-5 py-6 text-sm text-muted">No log output was reported for this run.</p>
        )}
      </Card>
    </div>
  );
}
