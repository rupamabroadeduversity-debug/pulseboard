import { createClient, type Client } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import * as schema from "./schema";
import { env } from "@/lib/env";

type DB = LibSQLDatabase<typeof schema>;

const globalForDb = globalThis as unknown as { __sccClient?: Client; __sccDb?: DB };

function createDb(): DB {
  const { DATABASE_URL, DATABASE_AUTH_TOKEN } = env();
  const client =
    globalForDb.__sccClient ?? createClient({ url: DATABASE_URL, authToken: DATABASE_AUTH_TOKEN });
  if (DATABASE_URL.startsWith("file:")) {
    // Enforce FK cascades and allow concurrent readers on the local file.
    void client.execute("PRAGMA foreign_keys = ON");
    void client.execute("PRAGMA journal_mode = WAL");
  }
  globalForDb.__sccClient = client;
  return drizzle(client, { schema });
}

export function db(): DB {
  if (!globalForDb.__sccDb) globalForDb.__sccDb = createDb();
  return globalForDb.__sccDb;
}

export { schema };
