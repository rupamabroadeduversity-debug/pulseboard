import { Suspense } from "react";
import Link from "next/link";
import { Rocket } from "lucide-react";
import { Badge, Card, CardHeader, cx } from "@/components/ui";
import { integrations } from "@/lib/env";
import { timeAgo } from "@/lib/format";
import { requestNow } from "@/lib/now";
import { getDeploySnapshot, needsDeploy } from "@/lib/services/deploys";

/** Overview card listing projects whose production is behind GitHub. Renders nothing when all are deployed. */
export function PendingDeploysCard() {
  return (
    <Suspense fallback={null}>
      <PendingDeploys />
    </Suspense>
  );
}

async function PendingDeploys() {
  const now = await requestNow();
  if (!integrations().deploys) return null;
  const { snapshot } = await getDeploySnapshot();
  const todo = snapshot?.items.filter(needsDeploy) ?? [];
  if (!snapshot || !todo.length) return null;

  return (
    <Card>
      <CardHeader
        title="Waiting for a production deploy"
        description={`Pushed to GitHub but not live on Vercel · checked ${timeAgo(new Date(snapshot.checkedAt), now)}`}
        action={
          <Link href="/deploys" className="text-xs font-medium text-accent-text hover:underline">
            View all
          </Link>
        }
      />
      <ul className="divide-y divide-border">
        {todo.slice(0, 6).map((i) => (
          <li key={i.projectId}>
            <Link href="/deploys" className="flex items-center gap-3 px-5 py-2.5 hover:bg-surface-2">
              <Rocket
                className={cx("size-4 shrink-0", i.status === "blocked" || i.status === "failed" ? "text-bad-text" : "text-warn-text")}
                aria-hidden
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-fg">{i.projectName}</p>
                <p className="truncate text-xs text-muted">
                  {i.repo} · {i.branch}
                  {i.head ? ` · latest "${i.head.message}" by ${i.head.author}` : ""}
                </p>
              </div>
              <Badge className="shrink-0">
                {i.status === "blocked"
                  ? "Blocked"
                  : i.status === "failed"
                    ? "Build failed"
                    : i.status === "deploying"
                      ? "Deploying"
                      : `${i.pendingCount}${i.pendingApprox && i.pendingCount >= 100 ? "+" : ""} commit${i.pendingCount === 1 ? "" : "s"}`}
              </Badge>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
