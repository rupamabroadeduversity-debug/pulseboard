import "server-only";
import { env } from "@/lib/env";
import { safeEqual } from "./token";

/** Validates `Authorization: Bearer <INGEST_TOKEN>` on machine-to-machine endpoints. */
export async function checkIngestAuth(request: Request): Promise<Response | null> {
  const expected = env().INGEST_TOKEN;
  if (!expected) {
    return Response.json({ error: "Ingest API disabled: INGEST_TOKEN is not configured" }, { status: 503 });
  }
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token || !(await safeEqual(token, expected))) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  return null;
}
