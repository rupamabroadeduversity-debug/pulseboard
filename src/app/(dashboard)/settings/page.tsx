import { Suspense } from "react";
import { headers } from "next/headers";
import { CheckCircle2, CircleDashed } from "lucide-react";
import { Badge, Card, CardHeader, PageHeader, PageSkeleton, cx } from "@/components/ui";
import { AutomationForm, DeleteButton, Disclosure, EditableRow, SiteForm } from "@/components/actions-ui";
import { listAutomations, listSites } from "@/lib/db/queries";
import { env, integrations } from "@/lib/env";
import { SourceBadge, isCodex } from "@/components/automation-bits";
import { lastCodexPush } from "@/lib/services/codex";
import { timeAgo } from "@/lib/format";
import { requestNow } from "@/lib/now";

export const metadata = { title: "Settings" };

export default function SettingsPage() {
  return (
    <>
      <PageHeader title="Settings" description="Sites, automations, integrations and the reporting API." />
      <Suspense fallback={<PageSkeleton />}>
        <Content />
      </Suspense>
    </>
  );
}

function Check({ ok, label, detail }: { ok: boolean; label: string; detail: string }) {
  const Icon = ok ? CheckCircle2 : CircleDashed;
  return (
    <li className="flex items-start gap-3 px-5 py-3">
      <Icon className={cx("mt-0.5 size-4 shrink-0", ok ? "text-good-text" : "text-subtle")} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-fg">{label}</p>
        <p className="text-xs text-muted">{detail}</p>
      </div>
      <Badge className={ok ? "text-good-text" : undefined}>{ok ? "Configured" : "Not configured"}</Badge>
    </li>
  );
}

async function Content() {
  const now = await requestNow();
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "http"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
  const [sites, autos] = await Promise.all([listSites(), listAutomations()]);
  const i = integrations();
  const codexPush = await lastCodexPush();
  const e = env();

  const runExample = `curl -X POST ${origin}/api/v1/runs \\
  -H "Authorization: Bearer $INGEST_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{
    "site": "${sites[0]?.slug ?? "aeglobal"}",
    "automation": "weekly-blog",
    "status": "running",
    "runId": "blog-2026-12-07-001"
  }'

# …when it finishes, post again with the same runId:
curl -X POST ${origin}/api/v1/runs \\
  -H "Authorization: Bearer $INGEST_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{
    "site": "${sites[0]?.slug ?? "aeglobal"}",
    "automation": "weekly-blog",
    "status": "success",
    "runId": "blog-2026-12-07-001",
    "summary": "Published 1 article",
    "metrics": { "words": 1450 },
    "log": "…full output…"
  }'`;

  const reportExample = `curl -X POST ${origin}/api/v1/reports \\
  -H "Authorization: Bearer $INGEST_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{
    "site": "${sites[0]?.slug ?? "aeglobal"}",
    "title": "AE Global — Google Search Console Report — 2026-12-16",
    "docUrl": "https://docs.google.com/document/d/<id>/edit",
    "reportDate": "2026-12-16",
    "periodStart": "2026-12-01", "periodEnd": "2026-12-14",
    "clicks": 21, "impressions": 540, "ctr": 0.039, "position": 11.8,
    "summary": "Clicks up 31% period over period…"
  }'`;

  return (
    <div className="space-y-8">
      <Card>
        <CardHeader title="Integrations" description="Configured through environment variables on the server" />
        <ul className="divide-y divide-border">
          <Check ok={i.auth} label="Dashboard login" detail="DASHBOARD_PASSWORD and SESSION_SECRET" />
          <Check ok={i.ingest} label="Automation reporting API" detail="INGEST_TOKEN — bearer token your automations send to /api/v1/*" />
          <Check ok={i.claudeApi} label={`Claude (${e.CLAUDE_MODEL})`} detail="ANTHROPIC_API_KEY — powers the Claude console and report metric extraction" />
          <Check ok={i.codexApi} label={`Codex (${e.CODEX_MODEL})`} detail="OPENAI_API_KEY — powers the Codex console" />
          <Check
            ok={i.cli}
            label="Local CLI mode"
            detail="AGENT_CLI_ENABLED=true runs `claude -p` / `codex exec` in each site's repository. Self-hosted servers only."
          />
          {i.codex ? (
            <Check
              ok
              label="Codex automations (this machine)"
              detail={`Reads Codex automations and runs from ${e.CODEX_HOME || "~/.codex"}${e.CODEX_SYNC_INTERVAL_MIN > 0 ? ` every ${e.CODEX_SYNC_INTERVAL_MIN} min` : " (background sync off)"}${codexPush ? ` · last sync ${timeAgo(new Date(codexPush.at), now)}` : ""}. Read-only.`}
            />
          ) : (
            <Check
              ok={Boolean(codexPush && now - codexPush.at < 30 * 60_000)}
              label="Codex agent"
              detail={
                codexPush
                  ? `Last push from ${codexPush.source} ${timeAgo(new Date(codexPush.at), now)} (${codexPush.automations} automations). Pushes every few minutes while the PC is on; offline for over 30 min shows as not configured.`
                  : "Run `npm run codex:agent` on the PC where Codex runs, with DASHBOARD_URL and INGEST_TOKEN in .env.codex-agent (README → Codex agent)."
              }
            />
          )}
          <Check
            ok={i.drive}
            label="Google Drive"
            detail="GOOGLE_SERVICE_ACCOUNT_EMAIL + GOOGLE_PRIVATE_KEY. Share each GSC folder with the service account (Viewer)."
          />
          <Check
            ok={i.deploys}
            label="Deploy tracking (Vercel + GitHub)"
            detail={`DEPLOYS_VERCEL_TOKEN, DEPLOYS_VERCEL_TEAM and DEPLOYS_GITHUB_TOKEN. Watches GitHub owners: ${e.DEPLOYS_GITHUB_OWNERS || "all"}. Deploy button ${i.deployTrigger ? "on" : "off"} (DEPLOYS_ALLOW_TRIGGER).`}
          />
          <Check ok label={`Database: ${i.database}`} detail={e.DATABASE_URL.startsWith("file:") ? e.DATABASE_URL : "DATABASE_URL (libSQL / Turso)"} />
        </ul>
      </Card>

      <section id="sites" className="scroll-mt-6">
        <Card>
          <CardHeader title="Sites" description="Websites tracked by the dashboard" />
          <div className="border-b border-border px-5 py-3">
            <Disclosure label="Add site">
              <SiteForm />
            </Disclosure>
          </div>
          <ul className="divide-y divide-border">
            {sites.map((s) => (
              <EditableRow
                key={s.id}
                summary={
                  <>
                    <p className="text-sm font-medium text-fg">
                      {s.name} <span className="font-mono text-xs text-subtle">/{s.slug}</span>
                    </p>
                    <p className="text-xs text-muted">
                      {s.domain || "No domain"} · {s.driveFolderId ? "Drive folder linked" : "No Drive folder"} ·{" "}
                      {s.repoPath ? `Repo: ${s.repoPath}` : "No repo path"}
                    </p>
                  </>
                }
                form={<SiteForm site={s} />}
                actions={
                  <DeleteButton
                    kind="site"
                    id={s.id}
                    confirmText={`Delete ${s.name}? This removes its automations, runs and report links from the dashboard.`}
                  />
                }
              />
            ))}
          </ul>
        </Card>
      </section>

      <section id="automations" className="scroll-mt-6">
        <Card>
          <CardHeader
            title="Automations"
            description="Each automation reports runs with its site slug + key"
          />
          {sites.length ? (
            <div className="border-b border-border px-5 py-3">
              <Disclosure label="Add automation">
                <AutomationForm sites={sites} />
              </Disclosure>
            </div>
          ) : null}
          <ul className="divide-y divide-border">
            {autos.map(({ automation: a, site }) => (
              <EditableRow
                key={a.id}
                summary={
                  <>
                    <p className="text-sm font-medium text-fg">
                      {a.name} <span className="text-muted">· {site.name}</span>
                    </p>
                    <p className="font-mono text-xs text-subtle">
                      site=&quot;{site.slug}&quot; automation=&quot;{a.key}&quot;
                      {a.triggerUrl ? " · trigger configured" : ""}
                    </p>
                    {isCodex(a) ? (
                      <p className="mt-1 flex items-center gap-1.5 text-xs text-muted">
                        <SourceBadge automation={a} /> Name, schedule and on/off state follow Codex on every sync.
                      </p>
                    ) : null}
                  </>
                }
                form={<AutomationForm sites={sites} automation={a} />}
                actions={
                  <DeleteButton kind="automation" id={a.id} confirmText={
                      isCodex(a)
                        ? `Delete ${a.name}? It is recreated on the next Codex sync while the automation exists in Codex.`
                        : `Delete ${a.name} on ${site.name} and its run history?`
                    } />
                }
              />
            ))}
          </ul>
        </Card>
      </section>

      <section id="integration" className="scroll-mt-6">
        <Card>
          <CardHeader
            title="Reporting API"
            description="Call these from your automation scripts, GitHub Actions, n8n or cron jobs"
          />
          <div className="space-y-5 px-5 py-4 text-sm text-muted">
            <div>
              <h3 className="mb-1 font-medium text-fg">1. Report run status</h3>
              <p className="mb-2">
                <code className="text-xs">status</code> is one of queued, running, success, warning, failed, cancelled.
                Unknown automation keys are created automatically. When a run is started with “Run now” or by an agent,
                the dashboard sends its <code className="text-xs">{"{{run_id}}"}</code> to your trigger URL — post it back as{" "}
                <code className="text-xs">runId</code>.
              </p>
              <pre className="overflow-x-auto rounded-lg border border-border bg-surface-2 p-3 font-mono text-xs text-fg">{runExample}</pre>
            </div>
            <div>
              <h3 className="mb-1 font-medium text-fg">2. Register a new GSC report doc</h3>
              <p className="mb-2">Upserts by document link. Alternatively let the dashboard import docs with “Sync Drive”.</p>
              <pre className="overflow-x-auto rounded-lg border border-border bg-surface-2 p-3 font-mono text-xs text-fg">{reportExample}</pre>
            </div>
            <div>
              <h3 className="mb-1 font-medium text-fg">3. Read status</h3>
              <pre className="overflow-x-auto rounded-lg border border-border bg-surface-2 p-3 font-mono text-xs text-fg">{`curl ${origin}/api/v1/status -H "Authorization: Bearer $INGEST_TOKEN"`}</pre>
            </div>
          </div>
        </Card>
      </section>
    </div>
  );
}
