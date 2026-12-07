import { spawn } from "node:child_process";
import { access } from "node:fs/promises";
import { env } from "@/lib/env";
import type { AgentProvider } from "@/lib/db/schema";
import type { AgentEvent } from "./types";

/**
 * Local CLI mode: runs Claude Code (`claude -p`) or Codex (`codex exec`) on the machine hosting the
 * dashboard, inside a site's repository. The prompt is passed on stdin, never on the command line,
 * so no user text is ever interpreted by a shell. Only for self-hosted deployments.
 */
export async function runCli(opts: {
  provider: AgentProvider;
  prompt: string;
  cwd: string;
  emit: (e: AgentEvent) => void;
  signal: AbortSignal;
}): Promise<string> {
  const e = env();
  if (!e.AGENT_CLI_ENABLED || process.env.VERCEL) {
    throw new Error("CLI mode is disabled. Set AGENT_CLI_ENABLED=true on a self-hosted server (not available on Vercel).");
  }
  if (!opts.cwd) throw new Error("Pick a site with a repository path (Settings → Sites) to run CLI commands.");
  await access(opts.cwd).catch(() => {
    throw new Error(`Repository path not found on server: ${opts.cwd}`);
  });

  const bin = opts.provider === "claude" ? e.CLAUDE_CLI_PATH : e.CODEX_CLI_PATH;
  const args = (opts.provider === "claude" ? e.CLAUDE_CLI_ARGS : e.CODEX_CLI_ARGS).split(/\s+/).filter(Boolean);
  // npm-installed CLIs are .cmd shims on Windows and need a shell; args are fixed config, not user input.
  const useShell = process.platform === "win32" && !/\.exe$/i.test(bin);

  opts.emit({ type: "status", message: `$ ${bin} ${args.join(" ")}  (cwd: ${opts.cwd})` });

  return new Promise<string>((resolve, reject) => {
    const child = spawn(bin, args, {
      cwd: opts.cwd,
      shell: useShell,
      env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    let out = "";
    let errOut = "";
    const timer = setTimeout(() => child.kill(), e.AGENT_CLI_TIMEOUT_MS);
    const onAbort = () => child.kill();
    opts.signal.addEventListener("abort", onAbort, { once: true });

    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      out += chunk;
      opts.emit({ type: "text", delta: chunk });
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      errOut += chunk;
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(new Error(`Could not start ${bin}: ${err.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      opts.signal.removeEventListener("abort", onAbort);
      if (code === 0) resolve(out.trim());
      else reject(new Error(`${bin} exited with code ${code}${errOut ? `\n${errOut.slice(-2000)}` : ""}`));
    });

    child.stdin.end(opts.prompt);
  });
}
