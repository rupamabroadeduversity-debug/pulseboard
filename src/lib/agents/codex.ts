import OpenAI from "openai";
import { env } from "@/lib/env";
import { agentTools, executeTool, SYSTEM_PROMPT, toolJsonSchema } from "./tools";
import type { AgentEvent, ChatTurn } from "./types";

const MAX_TOOL_ROUNDS = 12;

/** Codex via the OpenAI Responses API, using the same dashboard tools as Claude. */
export async function runCodex(opts: {
  history: ChatTurn[];
  prompt: string;
  actor: string;
  emit: (e: AgentEvent) => void;
  signal: AbortSignal;
}): Promise<string> {
  const { OPENAI_API_KEY, CODEX_MODEL } = env();
  if (!OPENAI_API_KEY) throw new Error("OPENAI_API_KEY is not configured.");
  const client = new OpenAI({ apiKey: OPENAI_API_KEY });

  const tools: OpenAI.Responses.FunctionTool[] = agentTools().map((t) => ({
    type: "function",
    name: t.name,
    description: t.description,
    parameters: toolJsonSchema(t),
    strict: false,
  }));

  const input: OpenAI.Responses.ResponseInputItem[] = [
    ...opts.history.map((m) => ({ role: m.role, content: m.content })),
    { role: "user", content: `${opts.prompt}\n\n(Today is ${new Date().toISOString().slice(0, 10)} UTC.)` },
  ];

  let finalText = "";
  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const stream = client.responses.stream(
      { model: CODEX_MODEL, instructions: SYSTEM_PROMPT, input, tools },
      { signal: opts.signal },
    );
    stream.on("response.output_text.delta", (e) => {
      finalText += e.delta;
      opts.emit({ type: "text", delta: e.delta });
    });
    const response = await stream.finalResponse();

    const calls = response.output.filter((o) => o.type === "function_call") as OpenAI.Responses.ResponseFunctionToolCall[];
    if (calls.length === 0) break;

    input.push(...(response.output as OpenAI.Responses.ResponseInputItem[]));
    const outputs = await Promise.all(
      calls.map(async (call) => {
        let args: unknown = {};
        try {
          args = call.arguments ? JSON.parse(call.arguments) : {};
        } catch {
          args = null;
        }
        opts.emit({ type: "tool_start", id: call.call_id, name: call.name, input: args });
        const res =
          args === null
            ? { ok: false as const, output: "INVALID_JSON: arguments were not valid JSON" }
            : await executeTool(call.name, args, { actor: opts.actor });
        opts.emit({ type: "tool_end", id: call.call_id, name: call.name, ok: res.ok, preview: res.output.slice(0, 400) });
        return { type: "function_call_output" as const, call_id: call.call_id, output: res.output };
      }),
    );
    input.push(...outputs);
    if (finalText && !finalText.endsWith("\n")) {
      finalText += "\n\n";
      opts.emit({ type: "text", delta: "\n\n" });
    }
  }
  return finalText.trim();
}
