import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { db, schema } from "@/lib/db";
import { AGENT_MODES, AGENT_PROVIDERS } from "@/lib/db/schema";
import { audit } from "@/lib/db/queries";
import { runClaude } from "@/lib/agents/claude";
import { runCodex } from "@/lib/agents/codex";
import { runCli } from "@/lib/agents/cli";
import type { AgentEvent, ChatTurn } from "@/lib/agents/types";

const bodySchema = z.object({
  sessionId: z.uuid().optional(),
  provider: z.enum(AGENT_PROVIDERS),
  mode: z.enum(AGENT_MODES).default("api"),
  site: z.string().max(100).optional(),
  prompt: z.string().trim().min(1).max(20_000),
});

const HISTORY_TURNS = 20;

// Agent turns with several tool calls can take minutes; Vercel's limit depends on the plan.
export const maxDuration = 300;

/** POST /api/agent — run one command against Claude or Codex and stream NDJSON events back. */
export async function POST(request: Request) {
  const user = await getSession();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: "Validation failed", issues: parsed.error.issues }, { status: 422 });
  }
  const { provider, mode, prompt } = parsed.data;
  const { agentSessions, agentMessages, sites } = schema;

  const site = parsed.data.site
    ? ((await db().select().from(sites).where(eq(sites.slug, parsed.data.site)).limit(1))[0] ?? null)
    : null;

  // Load or create the session.
  let sessionId = parsed.data.sessionId;
  let history: ChatTurn[] = [];
  if (sessionId) {
    const [existing] = await db().select().from(agentSessions).where(eq(agentSessions.id, sessionId)).limit(1);
    if (!existing) return Response.json({ error: "Session not found" }, { status: 404 });
    const rows = await db()
      .select()
      .from(agentMessages)
      .where(eq(agentMessages.sessionId, sessionId))
      .orderBy(desc(agentMessages.id))
      .limit(HISTORY_TURNS * 2);
    history = rows
      .reverse()
      .filter((m): m is typeof m & { role: "user" | "assistant" } => m.role === "user" || m.role === "assistant")
      .map((m) => ({ role: m.role, content: m.content }));
    // The API requires the conversation to start with a user turn.
    while (history[0]?.role === "assistant") history.shift();
  } else {
    sessionId = crypto.randomUUID();
    await db()
      .insert(agentSessions)
      .values({
        id: sessionId,
        provider,
        mode,
        siteId: site?.id ?? null,
        title: prompt.replace(/\s+/g, " ").slice(0, 80),
      });
  }

  await db().insert(agentMessages).values({ sessionId, role: "user", content: prompt });
  await audit(user.sub, "agent.command", `${provider}/${mode}`, prompt.slice(0, 500));

  const scopedPrompt = site && mode === "api" ? `[Focus site: ${site.name} (${site.slug}, ${site.domain})]\n${prompt}` : prompt;
  const encoder = new TextEncoder();
  const id = sessionId;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (e: AgentEvent) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(e)}\n`));
        } catch {
          // client went away; keep running so the result is still saved
        }
      };
      emit({ type: "session", id, title: prompt.slice(0, 80) });

      const tools: { name: string; ok: boolean }[] = [];
      const tracked = (e: AgentEvent) => {
        if (e.type === "tool_end") tools.push({ name: e.name, ok: e.ok });
        emit(e);
      };

      try {
        const args = { history, prompt: scopedPrompt, actor: user.sub, emit: tracked, signal: request.signal };
        const text =
          mode === "cli"
            ? await runCli({ provider, prompt, cwd: site?.repoPath ?? "", emit: tracked, signal: request.signal })
            : provider === "claude"
              ? await runClaude(args)
              : await runCodex(args);

        if (tools.length) {
          await db()
            .insert(agentMessages)
            .values({ sessionId: id, role: "tool", content: JSON.stringify(tools) });
        }
        await db()
          .insert(agentMessages)
          .values({ sessionId: id, role: "assistant", content: text || "_(no text output)_" });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error("[api/agent]", message);
        await db().insert(agentMessages).values({ sessionId: id, role: "error", content: message });
        emit({ type: "error", message });
      } finally {
        await db().update(agentSessions).set({ updatedAt: new Date() }).where(eq(agentSessions.id, id));
        emit({ type: "done" });
        try {
          controller.close();
        } catch {}
      }
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-store",
      "x-accel-buffering": "no",
    },
  });
}
