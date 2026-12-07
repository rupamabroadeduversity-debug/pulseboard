import { defineConfig } from "drizzle-kit";

const url = process.env.DATABASE_URL || process.env.DATABASE_TURSO_DATABASE_URL || process.env.TURSO_DATABASE_URL || "file:./data/dashboard.db";

export default defineConfig({
  schema: "./src/lib/db/schema.ts",
  out: "./drizzle",
  dialect: url.startsWith("file:") ? "sqlite" : "turso",
  dbCredentials: { url, authToken: process.env.DATABASE_AUTH_TOKEN || process.env.DATABASE_TURSO_AUTH_TOKEN || process.env.TURSO_AUTH_TOKEN },
});
