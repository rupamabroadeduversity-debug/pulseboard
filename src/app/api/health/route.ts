import { connection } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";

/** Liveness + database check for uptime monitors and container health checks. */
export async function GET() {
  await connection();
  try {
    await db().run(sql`select 1`);
    return Response.json({ status: "ok", time: new Date().toISOString() });
  } catch {
    return Response.json({ status: "degraded", database: "unreachable" }, { status: 503 });
  }
}
