import { mkdir } from "node:fs/promises";
import path from "node:path";
import { migrate } from "drizzle-orm/libsql/migrator";
import { count } from "drizzle-orm";
import { db, schema } from "./index";
import { env } from "@/lib/env";
import { GSC_DRIVE_FOLDER_ID, seedSites } from "./seed-data";

/** Applies pending SQL migrations from ./drizzle, then seeds an empty database. Idempotent. */
export async function runMigrations() {
  const { DATABASE_URL } = env();
  if (DATABASE_URL.startsWith("file:")) {
    const file = DATABASE_URL.replace(/^file:/, "");
    await mkdir(path.dirname(path.resolve(file)), { recursive: true });
  }
  await migrate(db(), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  await seedIfEmpty();
}

async function seedIfEmpty() {
  const [{ value }] = await db().select({ value: count() }).from(schema.sites);
  if (value > 0) return;

  await db().transaction(async (tx) => {
    for (const s of seedSites) {
      const [site] = await tx
        .insert(schema.sites)
        .values({
          slug: s.slug,
          name: s.name,
          domain: s.domain,
          gscProperty: s.gscProperty,
          driveFolderId: GSC_DRIVE_FOLDER_ID,
        })
        .returning();
      for (const a of s.automations) {
        await tx.insert(schema.automations).values({ ...a, siteId: site.id });
      }
      for (const r of s.reports) {
        await tx.insert(schema.reports).values({ ...r, siteId: site.id, source: "seed" });
      }
    }
    await tx.insert(schema.auditLog).values({
      actor: "system",
      action: "bootstrap",
      detail: `Seeded ${seedSites.length} sites with their GSC reports`,
    });
  });
}
