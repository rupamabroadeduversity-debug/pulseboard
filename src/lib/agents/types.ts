export type ChatTurn = { role: "user" | "assistant"; content: string };

/** Events streamed to the browser as newline-delimited JSON. */
export type AgentEvent =
  | { type: "session"; id: string; title: string }
  | { type: "text"; delta: string }
  | { type: "status"; message: string }
  | { type: "tool_start"; id: string; name: string; input: unknown }
  | { type: "tool_end"; id: string; name: string; ok: boolean; preview: string }
  | { type: "error"; message: string }
  | { type: "done" };
