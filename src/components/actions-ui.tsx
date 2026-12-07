"use client";

import { useActionState, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { Check, CheckCircle2, Copy, Loader2, Play, RefreshCw, Rocket, Trash2, XCircle } from "lucide-react";
import {
  checkDeploys,
  deployProject,
  deployProjects,
  deleteAutomation,
  deleteReport,
  deleteSite,
  runAutomationNow,
  saveAutomation,
  saveReport,
  saveSite,
  syncCodex,
  syncDrive,
  type ActionState,
} from "@/lib/actions";
import type { Automation, Site } from "@/lib/db/schema";
import { Button, Field, Input, Select, Textarea, cx } from "./ui";

export function Notice({ state }: { state: ActionState | null }) {
  if (!state || (!state.error && !state.message)) return null;
  const ok = !state.error;
  const Icon = ok ? CheckCircle2 : XCircle;
  return (
    <p
      role={ok ? "status" : "alert"}
      className={cx(
        "flex items-start gap-1.5 rounded-lg px-3 py-2 text-xs",
        ok ? "bg-good-soft text-good-text" : "bg-bad-soft text-bad-text",
      )}
    >
      <Icon className="mt-px size-3.5 shrink-0" />
      {state.error ?? state.message}
    </p>
  );
}

/** Small floating notice for one-click actions. */
function useFlash() {
  const [state, setState] = useState<ActionState | null>(null);
  useEffect(() => {
    if (!state) return;
    const t = setTimeout(() => setState(null), 6000);
    return () => clearTimeout(t);
  }, [state]);
  return [state, setState] as const;
}

export function SyncDriveButton() {
  return <SyncButton label="Sync Drive" action={syncDrive} />;
}

export function SyncCodexButton({ variant = "secondary" }: { variant?: "primary" | "secondary" }) {
  return <SyncButton label="Sync Codex" action={syncCodex} variant={variant} />;
}

function SyncButton({
  label,
  action,
  variant,
}: {
  label: string;
  action: () => Promise<ActionState>;
  variant?: "primary" | "secondary";
}) {
  const [pending, start] = useTransition();
  const [flash, setFlash] = useFlash();
  return (
    <div className="relative">
      <Button variant={variant} onClick={() => start(async () => setFlash(await action()))} disabled={pending}>
        {pending ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
        {label}
      </Button>
      {flash ? (
        <div className="absolute right-0 top-11 z-20 w-72">
          <Notice state={flash} />
        </div>
      ) : null}
    </div>
  );
}

export function CheckDeploysButton() {
  return <SyncButton label="Check now" action={checkDeploys} />;
}

export function DeployButton({
  projectId,
  projectName,
  sha,
  label = "Deploy",
  variant = "primary",
}: {
  projectId: string;
  projectName: string;
  sha: string;
  label?: string;
  variant?: "primary" | "secondary";
}) {
  const [pending, start] = useTransition();
  const [flash, setFlash] = useFlash();
  return (
    <div className="relative inline-block">
      <Button
        size="sm"
        variant={variant}
        disabled={pending}
        onClick={() => {
          if (confirm(`${label} ${projectName} (${sha.slice(0, 7)}) to production?`)) {
            start(async () => setFlash(await deployProject(projectId)));
          }
        }}
      >
        {pending ? <Loader2 className="size-3.5 animate-spin" /> : <Rocket className="size-3.5" />}
        {label}
      </Button>
      {flash ? (
        <div className="absolute right-0 top-10 z-20 w-72">
          <Notice state={flash} />
        </div>
      ) : null}
    </div>
  );
}

/** Deploys several projects in one click: every pending one, or every project. */
export function DeployAllButton({
  scope,
  projects,
  label,
  variant = "primary",
}: {
  scope: "pending" | "all";
  projects: string[];
  label: string;
  variant?: "primary" | "secondary";
}) {
  const [pending, start] = useTransition();
  const [flash, setFlash] = useFlash();
  if (!projects.length) return null;
  return (
    <div className="relative inline-block">
      <Button
        variant={variant}
        disabled={pending}
        onClick={() => {
          const list = projects.map((p) => `• ${p}`).join("\n");
          if (confirm(`Deploy ${projects.length} project${projects.length === 1 ? "" : "s"} to production?\n\n${list}`)) {
            start(async () => setFlash(await deployProjects(scope)));
          }
        }}
      >
        {pending ? <Loader2 className="size-4 animate-spin" /> : <Rocket className="size-4" />}
        {label}
      </Button>
      {flash ? (
        <div className="absolute right-0 top-11 z-20 w-80">
          <Notice state={flash} />
        </div>
      ) : null}
    </div>
  );
}

export function CopyTextButton({ text, label = "Copy list" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <Button
      variant="secondary"
      onClick={() => navigator.clipboard.writeText(text).then(() => setCopied(true), () => setCopied(false))}
    >
      {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
      {copied ? "Copied" : label}
    </Button>
  );
}

export function RunNowButton({ id, disabled, size = "sm" }: { id: number; disabled?: boolean; size?: "sm" | "md" }) {
  const [pending, start] = useTransition();
  const [flash, setFlash] = useFlash();
  return (
    <div className="relative inline-block">
      <Button
        size={size}
        variant="secondary"
        disabled={disabled || pending}
        title={disabled ? "Configure a trigger URL to run from the dashboard" : "Trigger this automation now"}
        onClick={() => {
          if (confirm("Trigger this automation now?")) start(async () => setFlash(await runAutomationNow(id)));
        }}
      >
        {pending ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
        Run now
      </Button>
      {flash ? (
        <div className="absolute right-0 top-10 z-20 w-72">
          <Notice state={flash} />
        </div>
      ) : null}
    </div>
  );
}

const deleters = {
  site: deleteSite,
  automation: deleteAutomation,
  report: deleteReport,
} as const;

export function DeleteButton({
  kind,
  id,
  label,
  confirmText,
}: {
  kind: keyof typeof deleters;
  id: number | string;
  label?: string;
  confirmText: string;
}) {
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      variant={label ? "danger" : "ghost"}
      disabled={pending}
      aria-label={label ?? "Delete"}
      title={label ?? "Delete"}
      onClick={() => {
        if (confirm(confirmText)) start(() => (deleters[kind] as (x: typeof id) => Promise<void>)(id));
      }}
    >
      {pending ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
      {label}
    </Button>
  );
}

function useResetOnSuccess(state: ActionState | null, onSuccess?: () => void) {
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok) {
      ref.current?.reset();
      onSuccess?.();
    }
  }, [state, onSuccess]);
  return ref;
}

function Submit({ pending, children }: { pending: boolean; children: ReactNode }) {
  return (
    <Button type="submit" variant="primary" disabled={pending}>
      {pending ? <Loader2 className="size-4 animate-spin" /> : null}
      {children}
    </Button>
  );
}

// ---------- Site form ----------

export function SiteForm({ site, onDone }: { site?: Site; onDone?: () => void }) {
  const [state, action, pending] = useActionState(saveSite, null);
  const ref = useResetOnSuccess(state, onDone);
  return (
    <form ref={site ? undefined : ref} action={action} className="grid gap-4 sm:grid-cols-2">
      {site ? <input type="hidden" name="id" value={site.id} /> : null}
      <Field label="Site name">
        <Input name="name" required defaultValue={site?.name} placeholder="Path Creator Tutorials" />
      </Field>
      <Field label="Slug" hint="Used in URLs and the API. Auto-generated if empty.">
        <Input name="slug" defaultValue={site?.slug} placeholder="pathcreators" />
      </Field>
      <Field label="Domain">
        <Input name="domain" defaultValue={site?.domain} placeholder="pathcreatortutorials.com" />
      </Field>
      <Field label="GSC property">
        <Input name="gscProperty" defaultValue={site?.gscProperty} placeholder="sc-domain:example.com" />
      </Field>
      <Field label="Drive folder (GSC reports)" hint="Folder ID or link. Docs whose title contains the site name are imported.">
        <Input name="driveFolderId" defaultValue={site?.driveFolderId} placeholder="https://drive.google.com/drive/folders/…" />
      </Field>
      <Field label="Repository path (CLI mode)" hint="Absolute path on the server where `claude`/`codex` run for this site.">
        <Input name="repoPath" defaultValue={site?.repoPath} placeholder="D:\\Projects\\pathcreators" />
      </Field>
      <Field label="Notes" className="sm:col-span-2">
        <Textarea name="notes" rows={2} defaultValue={site?.notes} />
      </Field>
      <div className="flex items-center gap-3 sm:col-span-2">
        <Submit pending={pending}>{site ? "Save site" : "Add site"}</Submit>
        <Notice state={state} />
      </div>
    </form>
  );
}

// ---------- Automation form ----------

export function AutomationForm({
  sites,
  automation,
  onDone,
}: {
  sites: Site[];
  automation?: Automation;
  onDone?: () => void;
}) {
  const [state, action, pending] = useActionState(saveAutomation, null);
  const ref = useResetOnSuccess(state, onDone);
  const a = automation;
  return (
    <form ref={a ? undefined : ref} action={action} className="grid gap-4 sm:grid-cols-2">
      {a ? <input type="hidden" name="id" value={a.id} /> : null}
      <Field label="Site">
        <Select name="siteId" defaultValue={a?.siteId ?? sites[0]?.id} required>
          {sites.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Name">
        <Input name="name" required defaultValue={a?.name} placeholder="Weekly blog" />
      </Field>
      <Field label="Key" hint="Your automation sends this as `automation` when reporting runs.">
        <Input name="key" defaultValue={a?.key} placeholder="weekly-blog" />
      </Field>
      <Field label="Type">
        <Select name="kind" defaultValue={a?.kind ?? "seo"}>
          <option value="seo">SEO</option>
          <option value="blog">Blog</option>
          <option value="gsc">GSC report</option>
          <option value="content">Content</option>
          <option value="monitoring">Monitoring</option>
          <option value="other">Other</option>
        </Select>
      </Field>
      <Field label="Schedule" hint="Text like “Daily 06:00 IST”, or an RRULE (FREQ=WEEKLY;BYDAY=MO;BYHOUR=9;TZID=Asia/Kolkata) to track next and missed runs.">
        <Input name="schedule" defaultValue={a?.scheduleRule || a?.schedule} placeholder="Every Monday 09:00 IST" />
      </Field>
      <Field label="Description">
        <Input name="description" defaultValue={a?.description} />
      </Field>
      <fieldset className="grid gap-4 rounded-lg border border-border p-4 sm:col-span-2 sm:grid-cols-[1fr_120px]">
        <legend className="px-1 text-xs font-medium text-muted">Trigger (optional) — enables “Run now”</legend>
        <Field label="Trigger URL" hint="Webhook, GitHub workflow_dispatch, n8n, Make, Zapier…">
          <Input name="triggerUrl" defaultValue={a?.triggerUrl} placeholder="https://api.github.com/repos/org/repo/actions/workflows/seo.yml/dispatches" />
        </Field>
        <Field label="Method">
          <Select name="triggerMethod" defaultValue={a?.triggerMethod ?? "POST"}>
            <option>POST</option>
            <option>PUT</option>
            <option>GET</option>
          </Select>
        </Field>
        <Field
          label="Body (JSON)"
          className="sm:col-span-2"
          hint="Placeholders: {{run_id}} {{site}} {{domain}} {{automation}}. Leave empty for a default payload."
        >
          <Textarea
            name="triggerBody"
            rows={3}
            className="font-mono text-xs"
            defaultValue={a?.triggerBody}
            placeholder={'{"ref":"main","inputs":{"run_id":"{{run_id}}","site":"{{site}}"}}'}
          />
        </Field>
        <Field
          label="Bearer token env var"
          className="sm:col-span-2"
          hint="Name of a server env var starting with TRIGGER_ (the secret itself is never stored in the database)."
        >
          <Input name="triggerAuthEnv" defaultValue={a?.triggerAuthEnv} placeholder="TRIGGER_GITHUB_TOKEN" />
        </Field>
      </fieldset>
      <label className="flex items-center gap-2 text-sm text-fg">
        <input type="checkbox" name="enabled" defaultChecked={a?.enabled ?? true} className="size-4 accent-[var(--accent)]" />
        Enabled
      </label>
      <div className="flex items-center gap-3 sm:col-span-2">
        <Submit pending={pending}>{a ? "Save automation" : "Add automation"}</Submit>
        <Notice state={state} />
      </div>
    </form>
  );
}

// ---------- Report form ----------

export function ReportForm({ sites, defaultSiteId }: { sites: Site[]; defaultSiteId?: number }) {
  const [state, action, pending] = useActionState(saveReport, null);
  const ref = useResetOnSuccess(state);
  return (
    <form ref={ref} action={action} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <Field label="Site">
        <Select name="siteId" defaultValue={defaultSiteId ?? sites[0]?.id} required>
          {sites.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Report date">
        <Input type="date" name="reportDate" required />
      </Field>
      <Field label="Document link" className="sm:col-span-2">
        <Input type="url" name="docUrl" required placeholder="https://docs.google.com/document/d/…" />
      </Field>
      <Field label="Title" className="sm:col-span-2 lg:col-span-4">
        <Input name="title" required placeholder="AE Global — Google Search Console Report — 2026-12-16" />
      </Field>
      <Field label="Period start">
        <Input type="date" name="periodStart" />
      </Field>
      <Field label="Period end">
        <Input type="date" name="periodEnd" />
      </Field>
      <Field label="Clicks">
        <Input type="number" min={0} name="clicks" />
      </Field>
      <Field label="Impressions">
        <Input type="number" min={0} name="impressions" />
      </Field>
      <Field label="CTR (%)">
        <Input type="number" min={0} max={100} step="0.01" name="ctrPct" />
      </Field>
      <Field label="Avg. position">
        <Input type="number" min={0} step="0.1" name="position" />
      </Field>
      <Field label="Summary" className="sm:col-span-2">
        <Input name="summary" placeholder="Key changes this period" />
      </Field>
      <div className="flex items-center gap-3 sm:col-span-2 lg:col-span-4">
        <Submit pending={pending}>Add report</Submit>
        <Notice state={state} />
      </div>
    </form>
  );
}

/** List row with an Edit toggle that expands the form full-width below the row. */
export function EditableRow({ summary, form, actions }: { summary: ReactNode; form: ReactNode; actions?: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="px-5 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">{summary}</div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant={open ? "ghost" : "secondary"} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            {open ? "Close" : "Edit"}
          </Button>
          {actions}
        </div>
      </div>
      {open ? <div className="mt-4 rounded-lg border border-border bg-surface-2/50 p-4">{form}</div> : null}
    </li>
  );
}

/** Collapsible container for add/edit forms. */
export function Disclosure({ label, children, defaultOpen = false }: { label: ReactNode; children: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div>
      <Button size="sm" variant={open ? "ghost" : "secondary"} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {open ? "Cancel" : label}
      </Button>
      {open ? <div className="mt-4">{children}</div> : null}
    </div>
  );
}
