import { JWT } from "google-auth-library";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { env } from "@/lib/env";
import { audit } from "@/lib/db/queries";
import { extractReportMetrics } from "./report-metrics";

const DRIVE = "https://www.googleapis.com/drive/v3";
const GOOGLE_DOC = "application/vnd.google-apps.document";

let jwt: JWT | null = null;

function client(): JWT {
  const { GOOGLE_SERVICE_ACCOUNT_EMAIL, GOOGLE_PRIVATE_KEY } = env();
  if (!GOOGLE_SERVICE_ACCOUNT_EMAIL || !GOOGLE_PRIVATE_KEY) {
    throw new Error("Google Drive is not configured (GOOGLE_SERVICE_ACCOUNT_EMAIL / GOOGLE_PRIVATE_KEY).");
  }
  jwt ??= new JWT({
    email: GOOGLE_SERVICE_ACCOUNT_EMAIL,
    // Env files usually store the PEM with literal "\n" sequences.
    key: GOOGLE_PRIVATE_KEY.replace(/\\n/g, "\n"),
    scopes: ["https://www.googleapis.com/auth/drive.readonly"],
  });
  return jwt;
}

async function driveFetch(path: string, params: Record<string, string>) {
  const { token } = await client().getAccessToken();
  const url = `${DRIVE}${path}?${new URLSearchParams(params)}`;
  const res = await fetch(url, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Drive API ${res.status}: ${(await res.text()).slice(0, 500)}`);
  return res;
}

type DriveFile = { id: string; name: string; webViewLink: string; modifiedTime: string; createdTime: string };

export async function listFolderDocs(folderId: string): Promise<DriveFile[]> {
  const files: DriveFile[] = [];
  let pageToken = "";
  do {
    const res = await driveFetch("/files", {
      q: `'${folderId.replace(/'/g, "")}' in parents and mimeType = '${GOOGLE_DOC}' and trashed = false`,
      fields: "nextPageToken, files(id, name, webViewLink, modifiedTime, createdTime)",
      pageSize: "200",
      orderBy: "createdTime desc",
      supportsAllDrives: "true",
      includeItemsFromAllDrives: "true",
      ...(pageToken ? { pageToken } : {}),
    });
    const json = (await res.json()) as { files: DriveFile[]; nextPageToken?: string };
    files.push(...json.files);
    pageToken = json.nextPageToken ?? "";
  } while (pageToken && files.length < 2000);
  return files;
}

/** Plain-text export of a Google Doc (capped to keep agent context bounded). */
export async function exportDocText(fileId: string, maxChars = 60_000): Promise<string> {
  const res = await driveFetch(`/files/${encodeURIComponent(fileId)}/export`, { mimeType: "text/plain" });
  const text = await res.text();
  return text.length > maxChars ? `${text.slice(0, maxChars)}\n\n[truncated at ${maxChars} characters]` : text;
}

/**
 * Plain text of a report doc: through the Drive API when a service account is configured, otherwise
 * Google Docs' own text export, which works for docs shared as "Anyone with the link" (the GSC folder is).
 */
export async function fetchDocText(fileId: string, maxChars = 60_000): Promise<string> {
  const { GOOGLE_SERVICE_ACCOUNT_EMAIL, GOOGLE_PRIVATE_KEY } = env();
  if (GOOGLE_SERVICE_ACCOUNT_EMAIL && GOOGLE_PRIVATE_KEY) return exportDocText(fileId, maxChars);
  const res = await fetch(`https://docs.google.com/document/d/${encodeURIComponent(fileId)}/export?format=txt`, {
    redirect: "follow",
    signal: AbortSignal.timeout(30_000),
  });
  // A doc that isn't link-shared redirects to the Google sign-in page (HTML).
  if (!res.ok || !(res.headers.get("content-type") ?? "").startsWith("text/plain")) {
    throw new Error(`Doc ${fileId} is not readable without sign-in (HTTP ${res.status}); share it as "Anyone with the link" or configure a service account.`);
  }
  return (await res.text()).slice(0, maxChars);
}

export function driveFileIdFromUrl(url: string): string | null {
  return url.match(/\/d\/([a-zA-Z0-9_-]{20,})/)?.[1] ?? url.match(/[?&]id=([a-zA-Z0-9_-]{20,})/)?.[1] ?? null;
}

/**
 * Imports new GSC report docs from each site's Drive folder. A doc belongs to a site when its
 * title contains the site's name or domain. New docs get metrics extracted by Claude when configured.
 */
export async function syncDriveReports(actor: string) {
  const sites = await db().select().from(schema.sites);
  const folderIds = new Set(sites.map((s) => s.driveFolderId).filter(Boolean));
  const fallback = env().GSC_DRIVE_FOLDER_ID;
  if (fallback) folderIds.add(fallback);
  if (!folderIds.size) throw new Error("No Drive folder configured on any site (Settings → Sites).");

  let imported = 0;
  let filled = 0;
  let skipped = 0;
  const errors: string[] = [];

  for (const folderId of folderIds) {
    const files = await listFolderDocs(folderId);
    const candidates = sites.filter((s) => !s.driveFolderId || s.driveFolderId === folderId);
    for (const file of files) {
      const title = file.name.toLowerCase();
      const site = candidates.find(
        (s) => title.includes(s.name.toLowerCase()) || (s.domain && title.includes(s.domain.toLowerCase())),
      );
      if (!site) {
        skipped++;
        continue;
      }
      const [existing] = await db()
        .select({ id: schema.reports.id, clicks: schema.reports.clicks })
        .from(schema.reports)
        .where(eq(schema.reports.driveFileId, file.id))
        .limit(1);
      if (existing) {
        // Already listed (e.g. recorded by the Codex sync) but without numbers: fill them in now.
        if (existing.clicks === null) {
          try {
            if (await fillReportMetrics(existing.id, file.id)) filled++;
          } catch (err) {
            errors.push(`${file.name}: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
        continue;
      }

      const reportDate = file.name.match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? file.createdTime.slice(0, 10);
      let metrics: Awaited<ReturnType<typeof extractReportMetrics>> = null;
      try {
        metrics = await extractReportMetrics(await exportDocText(file.id, 40_000));
      } catch (err) {
        errors.push(`${file.name}: ${err instanceof Error ? err.message : String(err)}`);
      }

      await db()
        .insert(schema.reports)
        .values({
          siteId: site.id,
          title: file.name,
          docUrl: file.webViewLink,
          driveFileId: file.id,
          reportDate,
          source: "drive",
          ...(metrics ?? {}),
        })
        .onConflictDoNothing();
      imported++;
    }
  }

  await audit(actor, "drive.sync", "", `imported=${imported} filled=${filled} unmatched=${skipped} errors=${errors.length}`);
  return { imported, filled, skipped, errors };
}

/** Reads a report doc and stores its headline metrics. True when metrics were found. */
export async function fillReportMetrics(reportId: number, fileId: string) {
  const metrics = await extractReportMetrics(await fetchDocText(fileId, 40_000));
  if (!metrics) return false;
  const { summary, ...numbers } = metrics;
  await db()
    .update(schema.reports)
    .set({ ...numbers, ...(summary ? { summary } : {}), updatedAt: new Date() })
    .where(eq(schema.reports.id, reportId));
  return true;
}
