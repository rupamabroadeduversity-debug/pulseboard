# Pulseboard

A private dashboard that puts everything in one place:

- **Automations**: live status, run history and logs for each site's blog and GSC automations, plus a "Run now" button.
- **Codex automations**: the blog and GSC automations scheduled in the Codex app are synced automatically: schedule, next run, missed runs, every past run with its timing and Codex's final report, the blog posts each run created, and the GSC report doc links.
- **GSC reports**: every Google Search Console report doc from Drive, with clicks, impressions, CTR and position per period.
- **Claude & Codex console**: ask questions or give commands. The agents read live dashboard data (runs, logs, reports) through tools and can trigger automations. A local CLI mode runs `claude -p` or `codex exec` inside a site's repository.

On first boot the database is seeded with three sites (Path Creator Tutorials, AE Global, Fund My Study Abroad), their automations, and the existing reports in the **Website GSC** Drive folder.

**Stack:** Next.js 16 (App Router, Cache Components / PPR), React 19, Tailwind 4, Drizzle ORM with libSQL (a local SQLite file, or Turso in production), Anthropic SDK and OpenAI SDK.

---

## Quick start

```bash
npm install
cp .env.example .env.local
npm run gen:secrets          # paste the three values into .env.local
npm run dev                  # http://localhost:3000
```

Sign in with `DASHBOARD_PASSWORD`. The database file is created at `./data/dashboard.db`, and migrations plus the seed run automatically on startup.

To enable each integration, set its environment variables (Settings shows which ones are configured):

| Feature | Variables |
|---|---|
| Claude console + automatic metric extraction | `ANTHROPIC_API_KEY` (optional: `CLAUDE_MODEL`, `CLAUDE_EFFORT`) |
| Codex console | `OPENAI_API_KEY` (optional: `CODEX_MODEL`) |
| Automation reporting API | `INGEST_TOKEN` |
| Drive sync + agents reading full report docs | `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_PRIVATE_KEY` |
| Local CLI mode (self-hosted only) | `AGENT_CLI_ENABLED=true`, plus a repo path on each site |

### Google Drive setup

1. In Google Cloud, create a service account and enable the **Google Drive API**.
2. Create a JSON key. Put `client_email` in `GOOGLE_SERVICE_ACCOUNT_EMAIL` and `private_key` in `GOOGLE_PRIVATE_KEY`. Keep the `\n` sequences and wrap the value in double quotes.
3. Share the **Website GSC** folder with the service account email as a **Viewer**.
4. Click **Sync Drive**. New docs whose title contains a site's name or domain are imported. If Claude is configured, it also extracts the headline metrics from each new doc.

---

## Codex automations (blog + GSC)

When the dashboard runs on the same machine as the Codex app, it reads the automations under `~/.codex` (set `CODEX_HOME` if Codex stores its data elsewhere). It never writes there, and your Codex prompts need no changes.

- **What is imported:**
  - each automation in `automations/<id>/automation.toml`: name, schedule (RRULE) and its active or paused state;
  - every run, with its start and end time, duration and Codex's final message. Run data comes from Codex's thread database and session files, and falls back to its turn history when a session file has been archived.
- **Blog runs:** the post title, route and category come from the post JSON the automation writes, or else from Codex's message. They are listed under **Blog posts** on each site page.
- **GSC runs:** the Google Doc link becomes a report entry. A run whose message says it was blocked or could not run is marked **failed**.
- **Mapping to sites:** a Codex automation is matched to a site by the repository folder it runs in, or else by the site name in its title. Existing GSC automations are linked rather than duplicated.
- **When it syncs:** at boot and every `CODEX_SYNC_INTERVAL_MIN` minutes (default 5; `0` turns it off). **Sync Codex** syncs on demand.
- **Missed runs:** a scheduled run that never started shows under **Needs attention**. Codex runs automations only while the app is open.

Schedules can also be set on your own automations: enter an RRULE such as `FREQ=WEEKLY;BYDAY=MO;BYHOUR=9;TZID=Asia/Kolkata` in the Schedule field to get the same next-run and missed-run tracking. Times are shown in `NEXT_PUBLIC_DISPLAY_TIMEZONE` (default `Asia/Kolkata`).

### Codex agent

When the dashboard is hosted (Vercel or a server), Codex data still lives only on the PC where the Codex app runs. The agent reads it there and pushes it to `POST /api/v1/codex`, authenticated with `INGEST_TOKEN`. Nothing else leaves the PC: it never reads Codex's login files.

On the Codex PC, in a clone of this repository:

```powershell
npm ci
copy .env.codex-agent.example .env.codex-agent   # set DASHBOARD_URL and INGEST_TOKEN
npm run codex:agent -- --once                     # test: should print "Pushed 5 automations, …"
powershell -ExecutionPolicy Bypass -File scripts\install-codex-agent.ps1   # start automatically at logon
```

The agent pushes every 5 minutes and only re-sends runs that changed. Its log is `data\codex-agent.log`. **Settings → Codex agent** shows when it last pushed.

---

## Connecting your automations

Each automation reports its status to the dashboard over HTTP, using `Authorization: Bearer $INGEST_TOKEN`.

| Endpoint | Purpose |
|---|---|
| `POST /api/v1/runs` | Create or update a run: `{ site, automation, status, runId?, summary?, log?, metrics?, startedAt?, finishedAt? }` |
| `POST /api/v1/reports` | Register a GSC report doc (upsert by `docUrl`) |
| `GET /api/v1/status` | JSON summary of every site |
| `GET /api/v1/runs?site=&status=&limit=` | Recent runs |
| `GET /api/health` | Liveness and database check (no auth) |

`site` takes a slug (`pathcreators`, `aeglobal`, `fundmystudyabroad`) or a domain. `status` is one of `queued`, `running`, `success`, `warning`, `failed` or `cancelled`. If you post twice with the same `runId`, the second post updates the first run, so a run can move from `running` to `success`.

**Node / TypeScript** (drop into an automation script):

```ts
async function report(status: string, extra: Record<string, unknown> = {}) {
  await fetch(`${process.env.DASHBOARD_URL}/api/v1/runs`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${process.env.INGEST_TOKEN}` },
    body: JSON.stringify({ site: "aeglobal", automation: "weekly-blog", runId: RUN_ID, status, ...extra }),
  }).catch(() => {}); // never let reporting break the automation
}
await report("running");
// ... do the work ...
await report("success", { summary: "Updated 14 meta descriptions", metrics: { pagesUpdated: 14 } });
```

**Python:**

```python
import os, requests
def report(status, **extra):
    requests.post(f"{os.environ['DASHBOARD_URL']}/api/v1/runs", timeout=10,
        headers={"Authorization": f"Bearer {os.environ['INGEST_TOKEN']}"},
        json={"site": "pathcreators", "automation": "weekly-blog", "runId": RUN_ID, "status": status, **extra})
```

**GitHub Actions** (report the outcome, including failures):

```yaml
- name: Report to dashboard
  if: always()
  run: |
    curl -sS -X POST "$DASHBOARD_URL/api/v1/runs" \
      -H "Authorization: Bearer ${{ secrets.INGEST_TOKEN }}" -H "Content-Type: application/json" \
      -d "{\"site\":\"aeglobal\",\"automation\":\"weekly-blog\",\"status\":\"${{ job.status == 'success' && 'success' || 'failed' }}\",\"runId\":\"gh-${{ github.run_id }}\"}"
```

### "Run now" and agent-triggered runs

To let the dashboard (or an agent) start a run, give the automation a **trigger URL** in Settings → Automations. The dashboard first records a `queued` run, then calls the URL. The body can use `{{run_id}}`, `{{site}}`, `{{domain}}` and `{{automation}}` as placeholders. Have the automation post that same `run_id` back as `runId`, so the queued run becomes `running` and then `success` or `failed`.

Example for GitHub `workflow_dispatch`:

- URL: `https://api.github.com/repos/<org>/<repo>/actions/workflows/seo.yml/dispatches`
- Body: `{"ref":"main","inputs":{"run_id":"{{run_id}}","site":"{{site}}"}}`
- Token env var: `TRIGGER_GITHUB_TOKEN`. Set this env var on the server; the database stores only its name, never the secret. Names must start with `TRIGGER_`.

---

## Claude & Codex

- **Dashboard agent (API mode).** Claude (`claude-opus-5-5` by default) uses the Messages API. Codex (`gpt-5-codex` by default, configurable) uses the OpenAI Responses API. Both have the same tools: `get_dashboard_overview`, `list_runs`, `get_run` (which includes logs), `list_gsc_reports`, `read_gsc_report` (full doc text from Drive), `list_automations` and `trigger_automation`. Set `AGENT_ALLOW_TRIGGERS=false` to make the agents read-only. Claude has server-side refusal fallbacks turned on (`fallbacks: "default"`).
- **Local CLI mode.** Your prompt goes to `claude -p` or `codex exec` over stdin, never as a shell argument, and runs inside the selected site's **repository path**. This needs the CLIs installed and signed in on the server, so it works only on a self-hosted machine, never on Vercel. Each CLI command runs independently, with no history carried between commands.

Every agent command is saved as a session and recorded in the activity log.

---

## Deploy tracking (Vercel)

For Vercel projects where a push to GitHub doesn't reach production on its own (for example, when
the Vercel account belongs to someone else and deploys are made by hand), the **Deploys** page
lists every project whose production deployment is behind its GitHub branch:

- how many commits are not live, with message, author and age, and a GitHub compare link
- whether Vercel **blocked** the automatic deploy (commit author not on the Vercel team) or the last build **failed**
- an **Open in Vercel** link per project, and **Copy list**: a plain-text list to paste into chat
- optional **Deploy** button that deploys the latest commit of the production branch (off unless `DEPLOYS_ALLOW_TRIGGER=true`)

The Overview shows the same list when something is waiting, and the agents can answer
"what needs deploying?" with the `list_pending_deploys` tool.

How it works: for each Vercel project linked to a watched GitHub owner, it reads the commit of the
live production deployment from the Vercel API and the head of the production branch from the
GitHub API, and compares them. The result is stored in the database and refreshed when a page is
opened and the last check is older than `DEPLOYS_STALE_MIN` (default 5 minutes), or with **Check now**.
Projects deployed from the CLI (no Git commit on the deployment) are compared by date.

Setup (environment variables, then redeploy the dashboard):

| Variable | Value |
|---|---|
| `DEPLOYS_VERCEL_TOKEN` | Vercel token from the account that owns the projects (Account Settings → Tokens), scoped to its team. It can deploy, so keep it secret. |
| `DEPLOYS_VERCEL_TEAM` | The team slug from `vercel.com/<slug>`, or its team ID |
| `DEPLOYS_GITHUB_TOKEN` | Fine-grained GitHub token for the organization's repositories, read-only **Contents** |
| `DEPLOYS_GITHUB_OWNERS` | GitHub owners to watch, comma-separated (default `pantech-software`) |
| `DEPLOYS_ALLOW_TRIGGER` | `true` to show the Deploy button (default off) |

## Deploying to production

### Option A: VPS or your own machine (recommended if you want CLI mode)

```bash
npm ci && npm run build
NODE_ENV=production npm start       # behind nginx/Caddy with HTTPS
```

Or with Docker:

```bash
docker build -t pulseboard .
docker run -d -p 3000:3000 --env-file .env.production -v pulseboard-data:/app/data pulseboard
```

### Option B: Vercel (GitHub → Vercel)

The dashboard runs on Vercel and the **Codex agent** runs on the PC where Codex runs, pushing Codex runs to it every few minutes.

**1. Create the database (Turso, free tier is enough).** Vercel's filesystem is temporary, so production uses Turso (hosted SQLite).

```bash
# https://docs.turso.tech/cli/installation  (Windows: use WSL, or create the database in the Turso web dashboard)
turso auth signup
turso db create seo-dashboard --location bom      # Mumbai
turso db show seo-dashboard --url                  # → DATABASE_URL (libsql://…)
turso db tokens create seo-dashboard               # → DATABASE_AUTH_TOKEN
```

**2. Generate secrets:** run `npm run gen:secrets` and keep the output. You need `SESSION_SECRET`, `INGEST_TOKEN` and a strong `DASHBOARD_PASSWORD`.

**3. Push to GitHub** (a private repository). `.env*` files, `data/` and `.vercel` are already ignored, so no secrets are committed.

```bash
git init && git add . && git commit -m "Pulseboard dashboard"
git branch -M main
git remote add origin https://github.com/<you>/pulseboard.git
git push -u origin main
```

**4. Import into Vercel:** go to vercel.com → **Add New → Project**, then pick the repository. The framework is detected automatically, and the `vercel-build` script applies database migrations before every build. Add these **Environment Variables** (Production):

| Variable | Value |
|---|---|
| `DASHBOARD_PASSWORD` | your login password |
| `SESSION_SECRET` | from `gen:secrets` |
| `INGEST_TOKEN` | from `gen:secrets` (the Codex agent uses the same value) |
| `DATABASE_URL` | `libsql://…` from step 1 (not needed if you add Turso through Vercel's **Turso integration**, which sets `DATABASE_TURSO_DATABASE_URL` / `DATABASE_TURSO_AUTH_TOKEN` with the prefix `DATABASE`, or `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` without one; all of these names work) |
| `DATABASE_AUTH_TOKEN` | token from step 1 |
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` | optional: enables the Claude and Codex consoles |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` / `GOOGLE_PRIVATE_KEY` | optional: enables **Sync Drive** |

Then click **Deploy**. Later pushes to `main` deploy automatically.

**5. Start the Codex agent on the Codex PC** (see [Codex agent](#codex-agent)).

**6. Optional custom domain:** in Vercel go to **Settings → Domains** and add e.g. `dashboard.yourdomain.com`. Vercel shows a CNAME record; add it in Namecheap under **Domain List → Manage → Advanced DNS**.

Notes: CLI mode is not available on Vercel. Agent conversations use up to 300 s per request, which needs Fluid compute (the default on new projects).

### Production checklist

- Use a long random `DASHBOARD_PASSWORD`, `SESSION_SECRET` (32+ characters) and `INGEST_TOKEN`. `npm run gen:secrets` generates all three.
- Serve over HTTPS. Session cookies are `Secure` and `HttpOnly` in production.
- Back up `data/dashboard.db` (or rely on Turso's backups).
- Keep `AGENT_CLI_ENABLED=false` unless the server is private to you: CLI mode can run code in your repositories.

### Security model

- A single admin password protects the app. Sessions are signed JWT cookies that last 7 days. Login is rate-limited per IP.
- The proxy blocks unauthenticated page and API access. Every Server Action and the agent route also re-check the session themselves.
- The machine API at `/api/v1/*` uses a constant-time bearer token comparison.
- Trigger secrets live only in server environment variables, and only `TRIGGER_*` names can be referenced.
- Agent tool inputs are validated with zod before they run.

---

## Development

```bash
npm run dev          # dev server
npm run typecheck    # tsc
npm run lint         # eslint
npm run db:generate  # after editing src/lib/db/schema.ts, generate a new SQL migration
npm run db:studio    # browse the database
```

```
src/
  app/(dashboard)/     pages: overview, sites/[slug], automations, runs/[id], reports, agents, settings
  app/api/agent        streaming agent endpoint (NDJSON)
  app/api/v1/*         token-authenticated reporting API
  lib/agents/          Claude + Codex loops, shared tools, CLI runner
  lib/services/        run ingestion & triggers, Drive sync, metric extraction
  lib/db/              schema, queries, migrations + first-boot seed
  proxy.ts             auth gate
drizzle/               SQL migrations (applied automatically on boot)
```
