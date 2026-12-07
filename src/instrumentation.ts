export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // Skip during `next build`; migrations run at boot (self-hosted) or in `vercel-build` (Vercel).
  if (process.env.NEXT_PHASE === "phase-production-build") return;

  const { env, integrations } = await import("@/lib/env");
  const e = env();
  if (process.env.VERCEL && e.DATABASE_URL.startsWith("file:")) {
    // Vercel's filesystem is temporary: a local SQLite file would lose every write.
    console.error("[db] DATABASE_URL must be a Turso/libSQL URL on Vercel (libsql://…). See README → Deploy to Vercel.");
  }

  if (!process.env.VERCEL) {
    const { runMigrations } = await import("@/lib/db/migrate");
    try {
      await runMigrations();
    } catch (err) {
      console.error("[db] migration failed", err);
      throw err;
    }
  }

  // Import Codex automations + runs from ~/.codex when it exists on this machine.
  if (integrations().codex) {
    const { startCodexSyncLoop } = await import("@/lib/services/codex");
    startCodexSyncLoop(e.CODEX_SYNC_INTERVAL_MIN);
  }
}
