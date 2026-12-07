"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AlertCircle,
  ArrowUp,
  Bot,
  CheckCircle2,
  Loader2,
  MessageSquarePlus,
  Square,
  Terminal,
  Trash2,
  Wrench,
  XCircle,
} from "lucide-react";
import { deleteAgentSession } from "@/lib/actions";
import type { AgentEvent } from "@/lib/agents/types";
import { Button, Select, cx } from "./ui";

type Provider = "claude" | "codex";
type Mode = "api" | "cli";
type ToolCall = { id: string; name: string; ok?: boolean; preview?: string };
type Msg =
  | { kind: "user"; text: string }
  | { kind: "assistant"; text: string; tools: ToolCall[]; status?: string; streaming?: boolean; provider: Provider }
  | { kind: "error"; text: string };

type Props = {
  sessions: { id: string; title: string; provider: Provider; mode: Mode; updatedAt: string }[];
  sites: { slug: string; name: string; hasRepo: boolean }[];
  session: {
    id: string;
    provider: Provider;
    mode: Mode;
    site?: string;
    messages: { id: number; role: "user" | "assistant" | "tool" | "error"; content: string }[];
  } | null;
  initialSite?: string;
  initialPrompt?: string;
  capabilities: { claudeApi: boolean; codexApi: boolean; cli: boolean; claudeModel: string; codexModel: string };
};

const SUGGESTIONS = [
  "What's the status of every automation right now?",
  "Compare the latest GSC reports for all sites and highlight wins and problems.",
  "Were there any failed runs this week? Diagnose each one.",
  "Which pages should we prioritise for SEO next, based on the latest GSC reports?",
];

function fromHistory(messages: NonNullable<Props["session"]>["messages"], provider: Provider): Msg[] {
  const out: Msg[] = [];
  let pendingTools: ToolCall[] = [];
  for (const m of messages) {
    if (m.role === "user") out.push({ kind: "user", text: m.content });
    else if (m.role === "error") out.push({ kind: "error", text: m.content });
    else if (m.role === "tool") {
      try {
        pendingTools = (JSON.parse(m.content) as { name: string; ok: boolean }[]).map((t, i) => ({
          id: `${m.id}-${i}`,
          ...t,
        }));
      } catch {
        pendingTools = [];
      }
    } else {
      out.push({ kind: "assistant", text: m.content, tools: pendingTools, provider });
      pendingTools = [];
    }
  }
  return out;
}

const timeAgoShort = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h}h` : `${Math.round(h / 24)}d`;
};

export function AgentConsole({ sessions, sites, session, initialSite, initialPrompt, capabilities }: Props) {
  const router = useRouter();
  const [provider, setProvider] = useState<Provider>(
    session?.provider ?? (capabilities.claudeApi || !capabilities.codexApi ? "claude" : "codex"),
  );
  const [mode, setMode] = useState<Mode>(session?.mode ?? "api");
  const [site, setSite] = useState<string>(session?.site ?? initialSite ?? "");
  const [sessionId, setSessionId] = useState<string | undefined>(session?.id);
  const [messages, setMessages] = useState<Msg[]>(() => (session ? fromHistory(session.messages, session.provider) : []));
  const [input, setInput] = useState(initialPrompt ?? "");
  const [busy, setBusy] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [, startTransition] = useTransition();

  const locked = Boolean(sessionId); // provider/mode are fixed once a session has started
  const available = mode === "cli" ? capabilities.cli : provider === "claude" ? capabilities.claudeApi : capabilities.codexApi;
  const cliNeedsRepo = mode === "cli" && !sites.find((s) => s.slug === site)?.hasRepo;

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  const updateLast = useCallback((fn: (m: Extract<Msg, { kind: "assistant" }>) => Msg) => {
    setMessages((prev) => {
      const next = [...prev];
      const last = next[next.length - 1];
      if (last?.kind === "assistant") next[next.length - 1] = fn(last);
      return next;
    });
  }, []);

  async function send(text: string) {
    const prompt = text.trim();
    if (!prompt || busy) return;
    setInput("");
    setBusy(true);
    setMessages((prev) => [
      ...prev,
      { kind: "user", text: prompt },
      { kind: "assistant", text: "", tools: [], streaming: true, provider },
    ]);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await fetch("/api/agent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionId, provider, mode, site: site || undefined, prompt }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error ?? `Request failed (${res.status})`);
      }
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const e = JSON.parse(line) as AgentEvent;
          handle(e);
        }
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setMessages((prev) => [...prev, { kind: "error", text: (err as Error).message }]);
      }
    } finally {
      updateLast((m) => ({ ...m, streaming: false, status: undefined }));
      setBusy(false);
      abortRef.current = null;
      startTransition(() => router.refresh());
      inputRef.current?.focus();
    }
  }

  function handle(e: AgentEvent) {
    switch (e.type) {
      case "session":
        if (!sessionId) {
          setSessionId(e.id);
          window.history.replaceState(null, "", `/agents?session=${e.id}`);
        }
        break;
      case "text":
        updateLast((m) => ({ ...m, text: m.text + e.delta, status: undefined }));
        break;
      case "status":
        updateLast((m) => ({ ...m, status: e.message }));
        break;
      case "tool_start":
        updateLast((m) => ({ ...m, tools: [...m.tools, { id: e.id, name: e.name }] }));
        break;
      case "tool_end":
        updateLast((m) => ({
          ...m,
          tools: m.tools.map((t) => (t.id === e.id ? { ...t, ok: e.ok, preview: e.preview } : t)),
        }));
        break;
      case "error":
        setMessages((prev) => [...prev, { kind: "error", text: e.message }]);
        break;
    }
  }

  return (
    <div className="grid h-[calc(100vh-11rem)] min-h-[560px] gap-4 lg:grid-cols-[260px_1fr]">
      {/* Session history */}
      <aside className="hidden flex-col overflow-hidden rounded-xl border border-border bg-surface lg:flex">
        <div className="border-b border-border p-3">
          <Link
            href="/agents"
            className="flex h-9 w-full items-center justify-center gap-2 rounded-lg border border-border-strong text-sm font-medium text-fg hover:bg-surface-2"
          >
            <MessageSquarePlus className="size-4" /> New session
          </Link>
        </div>
        <ul className="flex-1 space-y-0.5 overflow-y-auto p-2">
          {sessions.length === 0 && <li className="px-2 py-3 text-xs text-muted">No sessions yet</li>}
          {sessions.map((s) => (
            <li key={s.id} className="group relative">
              <Link
                href={`/agents?session=${s.id}`}
                className={cx(
                  "block rounded-lg px-2.5 py-2 pr-8 text-sm",
                  s.id === sessionId ? "bg-surface-3 text-fg" : "text-muted hover:bg-surface-2 hover:text-fg",
                )}
              >
                <span className="block truncate">{s.title}</span>
                <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-subtle">
                  {s.provider === "claude" ? "Claude" : "Codex"} · {s.mode.toUpperCase()} · {timeAgoShort(s.updatedAt)}
                </span>
              </Link>
              <button
                type="button"
                onClick={() => {
                  if (!confirm("Delete this session?")) return;
                  startTransition(async () => {
                    await deleteAgentSession(s.id);
                    if (s.id === sessionId) router.push("/agents");
                  });
                }}
                className="absolute right-1.5 top-2 hidden rounded p-1 text-subtle hover:bg-surface-3 hover:text-bad-text group-hover:block"
                aria-label="Delete session"
              >
                <Trash2 className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      </aside>

      {/* Console */}
      <section className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-border bg-surface">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2.5">
          <div className="inline-flex rounded-lg border border-border-strong p-0.5" role="radiogroup" aria-label="Agent">
            {(["claude", "codex"] as const).map((p) => (
              <button
                key={p}
                type="button"
                role="radio"
                aria-checked={provider === p}
                disabled={locked && provider !== p}
                onClick={() => setProvider(p)}
                className={cx(
                  "rounded-md px-3 py-1 text-xs font-medium transition-colors disabled:opacity-40",
                  provider === p ? "bg-fg text-bg" : "text-muted hover:text-fg",
                )}
              >
                {p === "claude" ? "Claude" : "Codex"}
              </button>
            ))}
          </div>
          <div className="inline-flex rounded-lg border border-border-strong p-0.5" role="radiogroup" aria-label="Mode">
            {(["api", "cli"] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={mode === m}
                disabled={(locked && mode !== m) || (m === "cli" && !capabilities.cli)}
                title={m === "cli" && !capabilities.cli ? "Enable with AGENT_CLI_ENABLED=true on a self-hosted server" : undefined}
                onClick={() => setMode(m)}
                className={cx(
                  "inline-flex items-center gap-1 rounded-md px-3 py-1 text-xs font-medium transition-colors disabled:opacity-40",
                  mode === m ? "bg-fg text-bg" : "text-muted hover:text-fg",
                )}
              >
                {m === "api" ? <Bot className="size-3.5" /> : <Terminal className="size-3.5" />}
                {m === "api" ? "Dashboard agent" : "Local CLI"}
              </button>
            ))}
          </div>
          <Select
            value={site}
            onChange={(e) => setSite(e.target.value)}
            className="h-8 w-auto! min-w-40 text-xs"
            aria-label="Focus site"
          >
            <option value="">{mode === "cli" ? "Pick a site repo…" : "All sites"}</option>
            {sites.map((s) => (
              <option key={s.slug} value={s.slug}>
                {s.name}
              </option>
            ))}
          </Select>
          <span className="ml-auto hidden text-[11px] text-subtle sm:block">
            {mode === "api"
              ? provider === "claude"
                ? capabilities.claudeModel
                : capabilities.codexModel
              : provider === "claude"
                ? "claude -p"
                : "codex exec"}
          </span>
        </div>

        <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-5 sm:px-6" aria-live="polite">
          {messages.length === 0 ? (
            <div className="mx-auto flex h-full max-w-xl flex-col items-center justify-center text-center">
              <div className="mb-3 rounded-full bg-accent-soft p-3">
                <Bot className="size-6 text-accent-text" />
              </div>
              <h2 className="text-base font-semibold text-fg">
                {mode === "cli" ? "Run a command in the site's repository" : "Ask about your sites"}
              </h2>
              <p className="mt-1 text-sm text-muted">
                {mode === "cli"
                  ? "Your prompt runs through the local Claude Code / Codex CLI inside the selected site's repo path."
                  : "The agent reads live automation runs, logs and GSC reports, and can trigger automations when you ask."}
              </p>
              {mode === "api" && (
                <div className="mt-5 grid w-full gap-2 sm:grid-cols-2">
                  {SUGGESTIONS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => send(s)}
                      disabled={!available || busy}
                      className="rounded-lg border border-border px-3 py-2.5 text-left text-xs text-muted transition-colors hover:border-border-strong hover:bg-surface-2 hover:text-fg disabled:opacity-50"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="mx-auto max-w-3xl space-y-5">
              {messages.map((m, i) => (
                <MessageView key={i} m={m} mode={mode} />
              ))}
            </div>
          )}
        </div>

        <div className="border-t border-border p-3 sm:p-4">
          {!available ? (
            <p className="mb-2 flex items-center gap-1.5 text-xs text-warn-text">
              <AlertCircle className="size-3.5" />
              {mode === "cli"
                ? "CLI mode is disabled on this server."
                : provider === "claude"
                  ? "Set ANTHROPIC_API_KEY on the server to use Claude."
                  : "Set OPENAI_API_KEY on the server to use Codex."}
            </p>
          ) : cliNeedsRepo ? (
            <p className="mb-2 flex items-center gap-1.5 text-xs text-warn-text">
              <AlertCircle className="size-3.5" /> Pick a site that has a repository path (Settings → Sites).
            </p>
          ) : null}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send(input);
            }}
            className="mx-auto flex max-w-3xl items-end gap-2 rounded-xl border border-border-strong bg-surface px-3 py-2 focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20"
          >
            <textarea
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send(input);
                }
              }}
              rows={Math.min(8, Math.max(1, input.split("\n").length))}
              placeholder={
                mode === "cli"
                  ? "e.g. Run the SEO audit script and summarise the issues it finds"
                  : `Message ${provider === "claude" ? "Claude" : "Codex"}… (Enter to send, Shift+Enter for a new line)`
              }
              className="max-h-48 flex-1 resize-none bg-transparent py-1.5 text-sm text-fg placeholder:text-subtle focus:outline-none"
              disabled={!available}
              aria-label="Command"
            />
            {busy ? (
              <Button type="button" size="sm" onClick={() => abortRef.current?.abort()} aria-label="Stop">
                <Square className="size-3.5" /> Stop
              </Button>
            ) : (
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={!input.trim() || !available || cliNeedsRepo}
                aria-label="Send"
              >
                <ArrowUp className="size-4" />
              </Button>
            )}
          </form>
        </div>
      </section>
    </div>
  );
}

const TOOL_LABELS: Record<string, string> = {
  get_dashboard_overview: "Read dashboard overview",
  list_runs: "Listed runs",
  get_run: "Read run log",
  list_gsc_reports: "Listed GSC reports",
  read_gsc_report: "Read GSC report",
  list_automations: "Listed automations",
  trigger_automation: "Triggered automation",
};

function MessageView({ m, mode }: { m: Msg; mode: Mode }) {
  if (m.kind === "user") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-accent px-4 py-2.5 text-sm text-white">
          {m.text}
        </div>
      </div>
    );
  }
  if (m.kind === "error") {
    return (
      <div className="flex items-start gap-2 rounded-lg bg-bad-soft px-3 py-2.5 text-sm text-bad-text" role="alert">
        <XCircle className="mt-0.5 size-4 shrink-0" />
        <pre className="whitespace-pre-wrap font-sans">{m.text}</pre>
      </div>
    );
  }
  return (
    <div className="flex gap-3">
      <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-surface-3 text-[11px] font-semibold text-fg">
        {m.provider === "claude" ? "C" : "X"}
      </div>
      <div className="min-w-0 flex-1">
        {m.tools.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {m.tools.map((t) => (
              <span
                key={t.id}
                title={t.preview}
                className="inline-flex items-center gap-1 rounded-md border border-border bg-surface-2 px-2 py-0.5 text-[11px] text-muted"
              >
                {t.ok === undefined ? (
                  <Loader2 className="size-3 animate-spin" />
                ) : t.ok ? (
                  <CheckCircle2 className="size-3 text-good-text" />
                ) : (
                  <XCircle className="size-3 text-bad-text" />
                )}
                <Wrench className="size-3" aria-hidden />
                {TOOL_LABELS[t.name] ?? t.name}
              </span>
            ))}
          </div>
        )}
        {m.text ? (
          mode === "cli" ? (
            <pre className="overflow-x-auto whitespace-pre-wrap rounded-lg bg-surface-2 p-3 font-mono text-xs text-fg">{m.text}</pre>
          ) : (
            <div className="prose-agent text-fg">
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{
                  a: ({ href, children }) => (
                    <a href={href} target="_blank" rel="noreferrer noopener">
                      {children}
                    </a>
                  ),
                }}
              >
                {m.text}
              </ReactMarkdown>
            </div>
          )
        ) : null}
        {m.streaming && !m.text ? (
          <div className="flex items-center gap-2 text-xs text-muted">
            <Loader2 className="size-3.5 animate-spin" /> {m.status ?? "Thinking…"}
          </div>
        ) : m.streaming && m.status ? (
          <div className="mt-1 text-xs text-muted">{m.status}</div>
        ) : null}
      </div>
    </div>
  );
}
