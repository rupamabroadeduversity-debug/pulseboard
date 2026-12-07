import { CalendarClock, TerminalSquare } from "lucide-react";
import type { Automation } from "@/lib/db/schema";
import { fmtDateTime, timeUntil } from "@/lib/format";
import { nextRun } from "@/lib/schedule";
import { Badge } from "./ui";

export const KIND_LABEL: Record<Automation["kind"], string> = {
  seo: "SEO",
  blog: "Blog",
  gsc: "GSC report",
  content: "Content",
  monitoring: "Monitoring",
  other: "Other",
};

export const isCodex = (a: Pick<Automation, "externalRef">) => Boolean(a.externalRef?.startsWith("codex:"));

/** "Codex" marker for automations that run inside Codex and are synced from ~/.codex. */
export function SourceBadge({ automation }: { automation: Pick<Automation, "externalRef"> }) {
  if (!isCodex(automation)) return null;
  return (
    <Badge>
      <TerminalSquare className="size-3" aria-hidden />
      Codex
    </Badge>
  );
}

/** Schedule text plus the next scheduled time when the schedule is machine-readable. */
export function ScheduleCell({
  automation: a,
  now,
}: {
  automation: Pick<Automation, "schedule" | "scheduleRule" | "enabled">;
  now: number;
}) {
  const next = a.enabled ? nextRun(a.scheduleRule, now) : null;
  return (
    <div className="min-w-0">
      <div className="text-muted">{a.schedule || "—"}</div>
      {next ? (
        <div className="mt-0.5 flex items-center gap-1 text-[11px] text-subtle" title={fmtDateTime(next)}>
          <CalendarClock className="size-3" aria-hidden />
          Next {timeUntil(next, now)}
        </div>
      ) : null}
    </div>
  );
}
