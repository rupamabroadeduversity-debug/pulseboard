import { Suspense } from "react";
import { connection } from "next/server";
import { SyncDriveButton } from "@/components/actions-ui";
import { integrations } from "@/lib/env";

/**
 * "Sync Drive" only appears when a Google service account is configured. Without one, GSC report
 * docs still arrive through the Codex agent (each GSC run carries its Google Doc link).
 */
export function DriveSyncSlot() {
  return (
    <Suspense fallback={null}>
      <DriveSync />
    </Suspense>
  );
}

async function DriveSync() {
  await connection();
  return integrations().drive ? <SyncDriveButton /> : null;
}
