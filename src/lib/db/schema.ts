import { sql } from "drizzle-orm";
import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

const timestamps = {
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
};

export const sites = sqliteTable("sites", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  domain: text("domain").notNull().default(""),
  gscProperty: text("gsc_property").notNull().default(""),
  driveFolderId: text("drive_folder_id").notNull().default(""),
  repoPath: text("repo_path").notNull().default(""),
  notes: text("notes").notNull().default(""),
  ...timestamps,
});

export const AUTOMATION_KINDS = ["seo", "blog", "gsc", "content", "monitoring", "other"] as const;
export const RUN_STATUSES = ["queued", "running", "success", "warning", "failed", "cancelled"] as const;
export const RUN_SOURCES = ["webhook", "manual", "agent", "system", "codex"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];
export type AutomationKind = (typeof AUTOMATION_KINDS)[number];

export const automations = sqliteTable(
  "automations",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    name: text("name").notNull(),
    kind: text("kind", { enum: AUTOMATION_KINDS }).notNull().default("seo"),
    description: text("description").notNull().default(""),
    schedule: text("schedule").notNull().default(""),
    /** iCalendar RRULE when the schedule is machine-readable (enables next-run and missed-run checks). */
    scheduleRule: text("schedule_rule").notNull().default(""),
    /** Link to an external automation, e.g. "codex:ae-global-weekly-seo-blog". */
    externalRef: text("external_ref").unique(),
    triggerUrl: text("trigger_url").notNull().default(""),
    triggerMethod: text("trigger_method").notNull().default("POST"),
    triggerBody: text("trigger_body").notNull().default(""),
    /** Name of an env var holding the bearer token for the trigger URL. The secret itself is never stored. */
    triggerAuthEnv: text("trigger_auth_env").notNull().default(""),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    lastStatus: text("last_status", { enum: RUN_STATUSES }),
    lastRunAt: integer("last_run_at", { mode: "timestamp_ms" }),
    ...timestamps,
  },
  (t) => [uniqueIndex("automations_site_key_idx").on(t.siteId, t.key)],
);

export const runs = sqliteTable(
  "runs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    automationId: integer("automation_id")
      .notNull()
      .references(() => automations.id, { onDelete: "cascade" }),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    externalId: text("external_id").unique(),
    status: text("status", { enum: RUN_STATUSES }).notNull(),
    source: text("source", { enum: RUN_SOURCES }).notNull().default("webhook"),
    startedAt: integer("started_at", { mode: "timestamp_ms" }),
    finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
    durationMs: integer("duration_ms"),
    summary: text("summary").notNull().default(""),
    log: text("log").notNull().default(""),
    /** JSON object of numeric/string metrics reported by the automation. */
    metrics: text("metrics").notNull().default("{}"),
    ...timestamps,
  },
  (t) => [
    index("runs_site_created_idx").on(t.siteId, t.createdAt),
    index("runs_automation_created_idx").on(t.automationId, t.createdAt),
  ],
);

export const REPORT_SOURCES = ["manual", "drive", "webhook", "seed", "codex"] as const;

export const reports = sqliteTable(
  "reports",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    docUrl: text("doc_url").notNull().unique(),
    driveFileId: text("drive_file_id").unique(),
    /** ISO date (YYYY-MM-DD) the report was produced. */
    reportDate: text("report_date").notNull(),
    periodStart: text("period_start"),
    periodEnd: text("period_end"),
    clicks: integer("clicks"),
    impressions: integer("impressions"),
    ctr: real("ctr"),
    position: real("position"),
    summary: text("summary").notNull().default(""),
    source: text("source", { enum: REPORT_SOURCES }).notNull().default("manual"),
    ...timestamps,
  },
  (t) => [index("reports_site_date_idx").on(t.siteId, t.reportDate)],
);

// Agent console tables: the console is removed for now; the tables are kept so existing data survives.
export const AGENT_PROVIDERS = ["claude", "codex"] as const;
export const AGENT_MODES = ["api", "cli"] as const;
export type AgentProvider = (typeof AGENT_PROVIDERS)[number];
export type AgentMode = (typeof AGENT_MODES)[number];

export const agentSessions = sqliteTable("agent_sessions", {
  id: text("id").primaryKey(),
  provider: text("provider", { enum: AGENT_PROVIDERS }).notNull(),
  mode: text("mode", { enum: AGENT_MODES }).notNull().default("api"),
  title: text("title").notNull().default("New session"),
  siteId: integer("site_id").references(() => sites.id, { onDelete: "set null" }),
  ...timestamps,
});

export const agentMessages = sqliteTable(
  "agent_messages",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    sessionId: text("session_id")
      .notNull()
      .references(() => agentSessions.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["user", "assistant", "tool", "error"] }).notNull(),
    content: text("content").notNull(),
    createdAt: timestamps.createdAt,
  },
  (t) => [index("agent_messages_session_idx").on(t.sessionId, t.id)],
);

export const auditLog = sqliteTable(
  "audit_log",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    actor: text("actor").notNull(),
    action: text("action").notNull(),
    target: text("target").notNull().default(""),
    detail: text("detail").notNull().default(""),
    createdAt: timestamps.createdAt,
  },
  (t) => [index("audit_created_idx").on(t.createdAt)],
);

/** Small key/value store for state that must survive serverless instances (rate limits, last agent push). */
export const appState = sqliteTable("app_state", {
  key: text("key").primaryKey(),
  value: text("value").notNull().default(""),
  updatedAt: timestamps.updatedAt,
});

export type Site = typeof sites.$inferSelect;
export type Automation = typeof automations.$inferSelect;
export type Run = typeof runs.$inferSelect;
export type Report = typeof reports.$inferSelect;
export type AgentSession = typeof agentSessions.$inferSelect;
export type AgentMessage = typeof agentMessages.$inferSelect;
export type AuditEntry = typeof auditLog.$inferSelect;
