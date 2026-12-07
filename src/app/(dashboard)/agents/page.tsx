import { Suspense } from "react";
import { connection } from "next/server";
import { AgentConsole } from "@/components/agent-console";
import { PageHeader, Skeleton } from "@/components/ui";
import { getAgentSession, listAgentSessions, listSites } from "@/lib/db/queries";
import { env, integrations } from "@/lib/env";

export const metadata = { title: "Claude & Codex" };

export default function AgentsPage({ searchParams }: PageProps<"/agents">) {
  return (
    <>
      <PageHeader
        title="Claude & Codex"
        description="Ask about automation status and GSC performance, diagnose failed runs, or trigger automations. Agents read live dashboard data through tools."
      />
      <Suspense fallback={<Skeleton className="h-[640px] rounded-xl" />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Content({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const sessionId = one("session");
  const [sessions, sites, current] = await Promise.all([
    listAgentSessions(40),
    listSites(),
    sessionId ? getAgentSession(sessionId) : Promise.resolve(null),
  ]);
  const i = integrations();
  const e = env();
  const currentSite = current?.session.siteId ? sites.find((s) => s.id === current.session.siteId)?.slug : undefined;

  return (
    <AgentConsole
      key={current?.session.id ?? "new"}
      sessions={sessions.map((s) => ({
        id: s.id,
        title: s.title,
        provider: s.provider,
        mode: s.mode,
        updatedAt: s.updatedAt.toISOString(),
      }))}
      sites={sites.map((s) => ({ slug: s.slug, name: s.name, hasRepo: Boolean(s.repoPath) }))}
      session={
        current
          ? {
              id: current.session.id,
              provider: current.session.provider,
              mode: current.session.mode,
              site: currentSite,
              messages: current.messages.map((m) => ({ id: m.id, role: m.role, content: m.content })),
            }
          : null
      }
      initialSite={one("site")}
      initialPrompt={one("prompt")}
      capabilities={{
        claudeApi: i.claudeApi,
        codexApi: i.codexApi,
        cli: i.cli,
        claudeModel: e.CLAUDE_MODEL,
        codexModel: e.CODEX_MODEL,
      }}
    />
  );
}
