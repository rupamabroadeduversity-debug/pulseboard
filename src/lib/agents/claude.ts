import Anthropic from "@anthropic-ai/sdk";
import { env } from "@/lib/env";
import { agentTools, executeTool, SYSTEM_PROMPT, toolJsonSchema } from "./tools";
import type { AgentEvent, ChatTurn } from "./types";

const MAX_TOOL_ROUNDS = 12;

/**
 * Claude via the Messages API: a streaming manual tool loop over the dashboard tools.
 * Server-side refusal fallbacks are enabled so a declined turn is retried on a fallback model.
 */
export async function runClaude(opts: {
  history: ChatTurn[];
  prompt: string;
  actor: string;
  emit: (e: AgentEvent) => void;
  signal: AbortSignal;
}): Promise<string> {
  const { ANTHROPIC_API_KEY, CLAUDE_MODEL, CLAUDE_EFFORT } = env();
  if (!ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not configured.");
  const client = new Anthropic({ apiKey: ANTHROPIC_API_KEY });

  const tools: Anthropic.Beta.BetaTool[] = agentTools().map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: toolJsonSchema(t),
    eager_input_streaming: true,
  }));

  const messages: Anthropic.Beta.BetaMessageParam[] = [
    ...opts.history.map((m) => ({ role: m.role, content: m.content })),
    { role: "user", content: opts.prompt },
  ];

  let finalText = "";
  let streamRetries = 0;

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const stream = client.beta.messages.stream(
      {
        model: CLAUDE_MODEL,
        max_tokens: 32000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: CLAUDE_EFFORT },
        system: [
          { type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } },
          { type: "text", text: `Today is ${new Date().toISOString().slice(0, 10)} (UTC).` },
        ],
        tools,
        messages,
      },
      { signal: opts.signal },
    );
    stream.on("text", (delta) => {
      finalText += delta;
      opts.emit({ type: "text", delta });
    });

    let message: Anthropic.Beta.BetaMessage;
    try {
      message = await stream.finalMessage();
      streamRetries = 0;
    } catch (err) {
      // A tool input that could not be parsed, or a dropped connection: re-issue the turn.
      if (err instanceof Anthropic.APIError || opts.signal.aborted || streamRetries++ >= 2) throw err;
      opts.emit({ type: "status", message: "Connection interrupted, retrying…" });
      continue;
    }

    if (message.stop_reason === "refusal") {
      const note = "\n\n_Claude declined this request._";
      finalText += note;
      opts.emit({ type: "text", delta: note });
      break;
    }
    if (message.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: message.content });
      continue;
    }

    const toolUses = message.content.filter(
      (b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use",
    );
    if (toolUses.length === 0) break;
    if (message.stop_reason === "max_tokens") {
      throw new Error("Claude's tool call was cut off (max_tokens). Try a narrower request.");
    }

    messages.push({ role: "assistant", content: message.content });

    const results = await Promise.all(
      toolUses.map(async (tu) => {
        opts.emit({ type: "tool_start", id: tu.id, name: tu.name, input: tu.input });
        const res = await executeTool(tu.name, tu.input, { actor: opts.actor });
        opts.emit({ type: "tool_end", id: tu.id, name: tu.name, ok: res.ok, preview: res.output.slice(0, 400) });
        return {
          type: "tool_result" as const,
          tool_use_id: tu.id,
          content: res.output,
          is_error: !res.ok,
        };
      }),
    );
    // All results for one assistant turn go back in a single user message.
    messages.push({ role: "user", content: results });
    if (finalText && !finalText.endsWith("\n")) {
      finalText += "\n\n";
      opts.emit({ type: "text", delta: "\n\n" });
    }
  }

  return finalText.trim();
}
