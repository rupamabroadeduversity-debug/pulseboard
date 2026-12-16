import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { ExternalLink, FileText, FolderOpen } from "lucide-react";
import { Badge, buttonClass, Card, CardHeader, EmptyState, PageHeader, PageSkeleton, Table, Td, Th, cx } from "@/components/ui";
import { DeleteButton, ReportForm } from "@/components/actions-ui";
import { DriveSyncSlot } from "@/components/drive-sync";
import { listReports, listSites } from "@/lib/db/queries";
import { GSC_DRIVE_FOLDER_ID } from "@/lib/db/seed-data";
import { fmtDate, fmtNumber, fmtPct, fmtPosition } from "@/lib/format";

export const metadata = { title: "GSC reports" };

export default function ReportsPage({ searchParams }: PageProps<"/reports">) {
  return (
    <>
      <PageHeader
        title="GSC reports"
        description="Google Search Console report documents from Drive, with headline metrics for each period."
        actions={
          <>
            <a
              href={`https://drive.google.com/drive/folders/${GSC_DRIVE_FOLDER_ID}`}
              target="_blank"
              rel="noreferrer"
              className={buttonClass("secondary")}
            >
              <FolderOpen className="size-4" /> Open Drive folder
            </a>
            <DriveSyncSlot />
          </>
        }
      />
      <Suspense fallback={<PageSkeleton />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Content({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const sp = await searchParams;
  const siteSlug = typeof sp.site === "string" ? sp.site : undefined;
  const sites = await listSites();
  const site = sites.find((s) => s.slug === siteSlug);
  const reports = await listReports({ siteId: site?.id, limit: 300 });

  const tabs = [{ slug: undefined, name: "All sites" }, ...sites.map((s) => ({ slug: s.slug, name: s.name }))];

  return (
    <div className="space-y-6">
      <nav className="flex flex-wrap gap-1.5" aria-label="Filter by site">
        {tabs.map((t) => {
          const active = t.slug === site?.slug;
          return (
            <Link
              key={t.slug ?? "all"}
              href={t.slug ? `/reports?site=${t.slug}` : "/reports"}
              aria-current={active ? "page" : undefined}
              className={cx(
                "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                active ? "border-transparent bg-fg text-bg" : "border-border-strong text-muted hover:text-fg",
              )}
            >
              {t.name}
            </Link>
          );
        })}
      </nav>

      <Card>
        <CardHeader
          title={site ? `${site.name} reports` : "All reports"}
          description={`${reports.length} document${reports.length === 1 ? "" : "s"}`}
        />
        {sites.length ? (
          <div className="border-b border-border px-5 py-4">
            <details>
              <summary className="cursor-pointer text-xs font-medium text-accent-text">Add a report by link</summary>
              <div className="mt-4">
                <ReportForm sites={sites} defaultSiteId={site?.id} />
              </div>
            </details>
          </div>
        ) : null}
        {reports.length ? (
          <>
          {/* Phones: one card per report. */}
          <ul className="divide-y divide-border sm:hidden">
            {reports.map(({ report: r, siteName, siteSlug }) => (
              <li key={r.id} className="px-4 py-3.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-2">
                    <FileText className="mt-0.5 size-4 shrink-0 text-accent-text" aria-hidden />
                    <div className="min-w-0">
                      <a
                        href={r.docUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-1 text-sm font-medium text-fg hover:underline"
                      >
                        {fmtDate(r.reportDate)} <ExternalLink className="size-3 text-subtle" />
                      </a>
                      <Link href={`/sites/${siteSlug}`} className="block truncate text-xs text-muted hover:text-fg">
                        {siteName}
                      </Link>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Badge>{r.source}</Badge>
                    <DeleteButton kind="report" id={r.id} confirmText={`Remove “${r.title}” from the dashboard? The Drive document is not touched.`} />
                  </div>
                </div>
                <dl className="mt-3 grid grid-cols-4 gap-2 rounded-lg bg-surface-2 px-3 py-2">
                  {[
                    ["Clicks", fmtNumber(r.clicks)],
                    ["Impr.", fmtNumber(r.impressions, { compact: true })],
                    ["CTR", fmtPct(r.ctr)],
                    ["Pos.", fmtPosition(r.position)],
                  ].map(([k, v]) => (
                    <div key={k} className="min-w-0">
                      <dt className="text-[11px] text-muted">{k}</dt>
                      <dd className="tabular truncate text-sm font-semibold text-fg">{v}</dd>
                    </div>
                  ))}
                </dl>
                {r.periodStart ? (
                  <p className="mt-1.5 text-[11px] text-subtle">
                    GSC {fmtDate(r.periodStart)} – {fmtDate(r.periodEnd)}
                  </p>
                ) : null}
                {r.summary ? <p className="mt-1.5 line-clamp-3 text-xs text-muted">{r.summary}</p> : null}
              </li>
            ))}
          </ul>
          <Table className="hidden sm:block">
            <thead>
              <tr>
                <Th>Report</Th>
                <Th>Site</Th>
                <Th>Period</Th>
                <Th className="text-right">Clicks</Th>
                <Th className="text-right">Impressions</Th>
                <Th className="text-right">CTR</Th>
                <Th className="text-right">Position</Th>
                <Th className="text-right">
                  <span className="sr-only">Actions</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {reports.map(({ report: r, siteName, siteSlug }) => (
                <tr key={r.id} className="hover:bg-surface-2">
                  <Td className="max-w-md">
                    <a href={r.docUrl} target="_blank" rel="noreferrer" className="group flex items-start gap-2">
                      <FileText className="mt-0.5 size-4 shrink-0 text-accent-text" />
                      <span className="min-w-0">
                        <span className="flex items-center gap-1 font-medium group-hover:underline">
                          {fmtDate(r.reportDate)} <ExternalLink className="size-3 text-subtle" />
                        </span>
                        {r.summary ? <span className="line-clamp-2 text-xs text-muted">{r.summary}</span> : null}
                      </span>
                    </a>
                  </Td>
                  <Td>
                    <Link href={`/sites/${siteSlug}`} className="whitespace-nowrap text-muted hover:text-fg">
                      {siteName}
                    </Link>
                  </Td>
                  <Td className="whitespace-nowrap text-xs text-muted">
                    {r.periodStart ? `${fmtDate(r.periodStart)} – ${fmtDate(r.periodEnd)}` : "—"}
                  </Td>
                  <Td className="tabular text-right">{fmtNumber(r.clicks)}</Td>
                  <Td className="tabular text-right">{fmtNumber(r.impressions)}</Td>
                  <Td className="tabular text-right">{fmtPct(r.ctr)}</Td>
                  <Td className="tabular text-right">{fmtPosition(r.position)}</Td>
                  <Td className="text-right">
                    <div className="flex items-center justify-end gap-1">
                      <Badge>{r.source}</Badge>
                      <DeleteButton kind="report" id={r.id} confirmText={`Remove “${r.title}” from the dashboard? The Drive document is not touched.`} />
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
          </>
        ) : (
          <EmptyState icon={FileText} title="No reports yet">
            New GSC reports arrive automatically from the Codex agent. You can also add one by link.
          </EmptyState>
        )}
      </Card>
    </div>
  );
}
