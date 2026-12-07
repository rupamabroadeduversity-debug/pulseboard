import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";

const bool = z
  .enum(["true", "false", "1", "0"])
  .optional()
  .transform((v) => v === "true" || v === "1");

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

  // Auth
  DASHBOARD_PASSWORD: z.string().min(1).optional(),
  SESSION_SECRET: z.string().min(32).optional(),
  INGEST_TOKEN: z.string().min(24).optional(),

  // Database (local SQLite file in dev, Turso/libSQL URL in production)
  DATABASE_URL: z.string().default("file:./data/dashboard.db"),
  DATABASE_AUTH_TOKEN: z.string().optional(),

  // Claude (Anthropic API)
  ANTHROPIC_API_KEY: z.string().optional(),
  CLAUDE_MODEL: z.string().default("claude-opus-5-5"),
  CLAUDE_EFFORT: z.enum(["low", "medium", "high", "xhigh", "max"]).default("medium"),

  // Codex (OpenAI API)
  OPENAI_API_KEY: z.string().optional(),
  CODEX_MODEL: z.string().default("gpt-5-codex"),

  // Local CLI mode (self-hosted only): runs `claude -p` / `codex exec` on this machine
  AGENT_CLI_ENABLED: bool,
  CLAUDE_CLI_PATH: z.string().default("claude"),
  CLAUDE_CLI_ARGS: z.string().default("-p --output-format text"),
  CODEX_CLI_PATH: z.string().default("codex"),
  CODEX_CLI_ARGS: z.string().default("exec -"),
  AGENT_CLI_TIMEOUT_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),

  // Codex automations sync (reads ~/.codex on the machine running the dashboard)
  CODEX_HOME: z.string().optional(),
  CODEX_SYNC_INTERVAL_MIN: z.coerce.number().min(0).default(5),

  // Agents may trigger automations via tool calls
  AGENT_ALLOW_TRIGGERS: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),

  // Google Drive (service account) for GSC report sync + reading report docs
  GOOGLE_SERVICE_ACCOUNT_EMAIL: z.string().optional(),
  GOOGLE_PRIVATE_KEY: z.string().optional(),
  GSC_DRIVE_FOLDER_ID: z.string().optional(),

  // Deploy tracking: lists Vercel projects whose production deployment is behind GitHub
  DEPLOYS_VERCEL_TOKEN: z.string().optional(),
  DEPLOYS_VERCEL_TEAM: z.string().optional(), // team ID (team_…) or team slug
  DEPLOYS_GITHUB_TOKEN: z.string().optional(), // read-only access to the repositories
  DEPLOYS_GITHUB_OWNERS: z.string().default("pantech-software"), // comma-separated; empty = every GitHub-linked project
  DEPLOYS_ALLOW_TRIGGER: bool, // shows a "Deploy to production" button
  DEPLOYS_STALE_MIN: z.coerce.number().min(1).default(5),
});

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;

/** Parsed, validated environment. Lazily evaluated so `next build` works without secrets. */
export function env(): Env {
  if (!cached) {
    const parsed = schema.safeParse({
      ...process.env,
      // Vercel's Turso integration names these <PREFIX>_TURSO_DATABASE_URL / <PREFIX>_TURSO_AUTH_TOKEN
      // (DATABASE_ or no prefix); accept those as well.
      DATABASE_URL: process.env.DATABASE_URL || process.env.DATABASE_TURSO_DATABASE_URL || process.env.TURSO_DATABASE_URL || undefined,
      DATABASE_AUTH_TOKEN: process.env.DATABASE_AUTH_TOKEN || process.env.DATABASE_TURSO_AUTH_TOKEN || process.env.TURSO_AUTH_TOKEN || undefined,
    });
    if (parsed.success && process.env.VERCEL && parsed.data.DATABASE_URL.startsWith("file:")) {
      throw new Error("Invalid environment configuration: set DATABASE_URL (or install the Turso integration) to a libsql:// URL on Vercel.");
    }
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
      throw new Error(`Invalid environment configuration: ${issues}`);
    }
    cached = parsed.data;
  }
  return cached;
}

export function integrations() {
  const e = env();
  return {
    auth: Boolean(e.DASHBOARD_PASSWORD && e.SESSION_SECRET),
    ingest: Boolean(e.INGEST_TOKEN),
    claudeApi: Boolean(e.ANTHROPIC_API_KEY),
    codexApi: Boolean(e.OPENAI_API_KEY),
    // CLI mode spawns local programs: never on serverless hosts.
    cli: e.AGENT_CLI_ENABLED && !process.env.VERCEL,
    hosted: Boolean(process.env.VERCEL),
    drive: Boolean(e.GOOGLE_SERVICE_ACCOUNT_EMAIL && e.GOOGLE_PRIVATE_KEY),
    deploys: Boolean(e.DEPLOYS_VERCEL_TOKEN),
    deployTrigger: Boolean(e.DEPLOYS_VERCEL_TOKEN && e.DEPLOYS_ALLOW_TRIGGER),
    codex: existsSync(path.join(codexHome(), "automations")),
    database: e.DATABASE_URL.startsWith("file:") ? "Local SQLite" : "Remote libSQL",
  };
}

/** Codex's data directory (contains automations/, sessions/ and its state database). */
export function codexHome() {
  return env().CODEX_HOME || path.join(os.homedir(), ".codex");
}
