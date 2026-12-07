"use client";

import { AlertTriangle } from "lucide-react";
import { Button, Card } from "@/components/ui";

export default function DashboardError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <Card className="mx-auto mt-10 max-w-lg p-8 text-center">
      <div className="mx-auto mb-3 flex size-10 items-center justify-center rounded-full bg-bad-soft">
        <AlertTriangle className="size-5 text-bad-text" />
      </div>
      <h2 className="text-base font-semibold text-fg">Something went wrong loading this page</h2>
      <p className="mt-1 text-sm text-muted">
        {error.digest ? `Error reference: ${error.digest}` : error.message}
      </p>
      <Button className="mt-5" onClick={() => retry()}>
        Try again
      </Button>
    </Card>
  );
}
