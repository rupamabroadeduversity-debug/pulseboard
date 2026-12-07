import { z } from "zod";
import { AUTOMATION_KINDS, RUN_STATUSES } from "@/lib/db/schema";

/**
 * What the Codex reader produces and the importer consumes. Locally the dashboard builds it itself;
 * when hosted (e.g. on Vercel) the Codex agent on the PC builds it and POSTs it to /api/v1/codex.
 */
export const codexSnapshotSchema = z.object({
  /** Machine the snapshot came from (shown in Settings). */
  source: z.string().max(100).default("local"),
  collectedAt: z.number().int(),
  automations: z
    .array(
      z.object({
        id: z.string().min(1).max(120),
        name: z.string().min(1).max(200),
        kind: z.enum(AUTOMATION_KINDS),
        mode: z.enum(["cron", "heartbeat"]),
        active: z.boolean(),
        rrule: z.string().max(500),
        cwd: z.string().max(500).nullable(),
        model: z.string().max(100).nullable(),
      }),
    )
    .max(200),
  runs: z
    .array(
      z.object({
        externalId: z.string().min(1).max(300),
        automationId: z.string().min(1).max(120),
        status: z.enum(RUN_STATUSES),
        startedAt: z.number().int(),
        finishedAt: z.number().int().nullable(),
        durationMs: z.number().int().nullable(),
        summary: z.string().max(2000),
        log: z.string().max(200_000),
        metrics: z.record(z.string(), z.union([z.string(), z.number(), z.null()])),
        reportDoc: z.string().url().max(500).nullable(),
      }),
    )
    .max(500),
});

export type CodexSnapshot = z.infer<typeof codexSnapshotSchema>;
export type CodexSnapshotRun = CodexSnapshot["runs"][number];
