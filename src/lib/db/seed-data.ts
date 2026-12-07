/**
 * Initial data inserted on first boot (only when the sites table is empty).
 * Report links and figures come from the existing "Website GSC" Google Drive folder.
 * Metrics are only filled where the report states them; everything else stays null.
 */

export const GSC_DRIVE_FOLDER_ID = "1R4Bg4nlgOGv77tOJ1iMEh-Ez0H1dOTMz";

const doc = (id: string) => `https://docs.google.com/document/d/${id}/edit`;

export const seedSites = [
  {
    slug: "pathcreators",
    name: "Path Creator Tutorials",
    domain: "pathcreatortutorials.com",
    gscProperty: "sc-domain:pathcreatortutorials.com",
    automations: [
      {
        key: "gsc-report",
        name: "GSC report",
        kind: "gsc" as const,
        description: "Pulls Google Search Console performance and writes the report doc to Drive.",
      },
    ],
    reports: [
      {
        title: "Path Creator Tutorials — Google Search Console Report — 2026-12-02",
        driveFileId: "1T7IozEbrTVjgKIowEoUOcqfyBdfj4OxopRC8Mxi5Quo",
        reportDate: "2026-12-02",
        periodStart: "2026-11-17",
        periodEnd: "2026-11-30",
        clicks: 14,
        impressions: 1612,
        ctr: 0.009,
        position: 11.5,
        summary:
          "Impressions rose from 590 to 1,612 and average position improved from 12.6 to 11.5. Clicks grew from 12 to 14. The CBSE date-sheet guide earned 572 impressions from zero; CTR fell to 0.9%.",
      },
      {
        title: "Path Creator Tutorials — Google Search Console Report — 2026-11-16",
        driveFileId: "10MifpBNojlvdzwXbhOfraILV12caElQNNb_lp6T_nrA",
        reportDate: "2026-11-16",
      },
      {
        title: "Path Creator Tutorials — Google Search Console Report — 2026-11-13",
        driveFileId: "1GVH3dzu7h5njJYA-M-ertFFlfoiUHcY3rOEDCnxqpGg",
        reportDate: "2026-11-13",
      },
    ],
  },
  {
    slug: "aeglobal",
    name: "AE Global",
    domain: "aeglobal.study",
    gscProperty: "sc-domain:aeglobal.study",
    automations: [
      {
        key: "gsc-report",
        name: "GSC report",
        kind: "gsc" as const,
        description: "Pulls Google Search Console performance and writes the report doc to Drive.",
      },
    ],
    reports: [
      {
        title: "AE Global — Google Search Console Report — 2026-12-02",
        driveFileId: "1bnHj41rjq4UmbaKPDVtr30b0a08TA-RttnB0UZMqmHs",
        reportDate: "2026-12-02",
        periodStart: "2026-11-17",
        periodEnd: "2026-11-30",
        clicks: 16,
        impressions: 466,
        ctr: 16 / 466,
        position: 12.7,
        summary:
          "Clicks rose from 9 to 16 and impressions from 209 to 466. Average position improved from 16.9 to 12.7. CTR fell even as visibility grew; 25 crawled URLs are still excluded.",
      },
      {
        title: "AE Global — Google Search Console Report — 2026-11-16",
        driveFileId: "1Bb8RzxP8skBL9nw6WrK4cZC5p7IjZyZRy61G2mxvvpw",
        reportDate: "2026-11-16",
      },
      {
        title: "AE Global — Google Search Console Report — 2026-11-13",
        driveFileId: "1DYkAndi6UL61fFb6YoziZNFwXCvaIHdU05H_y0oY_NA",
        reportDate: "2026-11-13",
      },
    ],
  },
  {
    slug: "fundmystudyabroad",
    name: "Fund My Study Abroad",
    domain: "fundmystudyabroad.com",
    gscProperty: "sc-domain:fundmystudyabroad.com",
    automations: [
      {
        key: "gsc-report",
        name: "GSC report",
        kind: "gsc" as const,
        description: "Pulls Google Search Console performance and writes the report doc to Drive.",
      },
    ],
    reports: [
      {
        title: "Fund My Study Abroad — Google Search Console Report — 2026-12-02",
        driveFileId: "1TNIeqM2m18BiGBaj5pPHKaMrHnvgXsHQzwPltVbahnY",
        reportDate: "2026-12-02",
        periodStart: "2026-11-17",
        periodEnd: "2026-11-30",
        clicks: 2,
        impressions: 102,
        ctr: 2 / 102,
        summary:
          "Impressions grew from 33 to 102. Clicks fell from 3 to 2, CTR decreased and average position weakened. Sitemap discovery rose from 3 to 60 URLs.",
      },
      {
        title: "Fund My Study Abroad — Google Search Console Report — 2026-11-16",
        driveFileId: "1QC--p7C33fE4UlYaW2o9ze0z2WuRrEja1xV0MC6YpHQ",
        reportDate: "2026-11-16",
      },
      {
        title: "Fund My Study Abroad — Google Search Console Report — 2026-11-13",
        driveFileId: "1B2pN4AMmmz9aJn9TIcbOLHmVFoPcD8Fr2nPx7T0DeqY",
        reportDate: "2026-11-13",
      },
    ],
  },
].map((s) => ({
  ...s,
  reports: s.reports.map((r) => ({ ...r, docUrl: doc(r.driveFileId) })),
}));
