import { checkIngestAuth } from "@/lib/auth/ingest";
import { codexSnapshotSchema } from "@/lib/codex/snapshot";
import { applyCodexSnapshot, lastCodexPush } from "@/lib/services/codex";

export const maxDuration = 60;

/**
 * POST /api/v1/codex — the Codex agent on the PC that runs Codex pushes its automations and runs here
 * (scripts/codex-agent.ts). Large histories are sent in several requests; each carries all automations.
 */
export async function POST(request: Request) {
  const denied = await checkIngestAuth(request);
  if (denied) return denied;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Body must be JSON" }, { status: 400 });
  }
  const parsed = codexSnapshotSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Validation failed", issues: parsed.error.issues.slice(0, 20) }, { status: 422 });
  }
  const result = await applyCodexSnapshot(parsed.data, "codex-agent", { quiet: true });
  return Response.json({ ok: true, ...result });
}

/** GET /api/v1/codex — when the agent last pushed (for health checks). */
export async function GET(request: Request) {
  const denied = await checkIngestAuth(request);
  if (denied) return denied;
  return Response.json({ lastPush: await lastCodexPush() });
}
