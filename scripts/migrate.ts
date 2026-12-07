/**
 * Applies database migrations (and seeds an empty database). Runs during `vercel-build`, so every
 * deployment's schema is ready before traffic arrives; self-hosted servers also run it at boot.
 */
import { runMigrations } from "../src/lib/db/migrate";

runMigrations()
  .then(() => {
    console.log("[db] migrations applied");
    process.exit(0);
  })
  .catch((err) => {
    console.error("[db] migration failed:", err);
    process.exit(1);
  });
