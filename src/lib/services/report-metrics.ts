import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { env } from "@/lib/env";

const MetricsSchema = z.object({
  periodStart: z.string().nullable().describe("Current period start, YYYY-MM-DD"),
  periodEnd: z.string().nullable().describe("Current period end, YYYY-MM-DD"),
  clicks: z.number().int().nullable(),
  impressions: z.number().int().nullable(),
  ctr: z.number().nullable().describe("Click-through rate as a fraction, e.g. 0.034 for 3.4%"),
  position: z.number().nullable().describe("Average position"),
  summary: z.string().describe("Two or three sentence executive summary, plain text"),
});

export type ReportMetrics = z.infer<typeof MetricsSchema>;

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

function isoDate(day: string, month: string, year: string) {
  const m = MONTHS.findIndex((x) => x.startsWith(month.toLowerCase().slice(0, 3)));
  return m < 0 ? null : `${year}-${String(m + 1).padStart(2, "0")}-${day.padStart(2, "0")}`;
}

/** "1–14 December 2026", "31 October–13 November 2026" or "December 1–14, 2026" → [start, end]. */
export function parsePeriod(text: string): [string, string] | null {
  const M = "([A-Za-z]{3,9})";
  // "31 October 2026–13 November 2026"
  let m = text.match(new RegExp(`(\\d{1,2})\\s+${M},?\\s+(\\d{4})\\s*[–—-]\\s*(\\d{1,2})\\s+${M},?\\s+(\\d{4})`));
  if (m) {
    const a = isoDate(m[1], m[2], m[3]);
    const b = isoDate(m[4], m[5], m[6]);
    if (a && b) return [a, b];
  }
  m = text.match(new RegExp(`(\\d{1,2})\\s*(?:${M}\\s*)?[–—-]\\s*(\\d{1,2})\\s+${M},?\\s+(\\d{4})`));
  if (m) {
    const [, d1, m1, d2, m2, y] = m;
    const a = isoDate(d1, m1 ?? m2, y);
    const b = isoDate(d2, m2, y);
    if (a && b) return [a, b];
  }
  m = text.match(new RegExp(`${M}\\s+(\\d{1,2})\\s*[–—-]\\s*(?:${M}\\s+)?(\\d{1,2}),?\\s+(\\d{4})`));
  if (m) {
    const [, m1, d1, m2, d2, y] = m;
    const a = isoDate(d1, m1, y);
    const b = isoDate(d2, m2 ?? m1, y);
    if (a && b) return [a, b];
  }
  return null;
}

/**
 * Reads the headline metrics straight from the "KPI comparison" table the Codex GSC automation writes
 * (Metric | Current | Previous | …) and the "Current period" line. No API key needed. Returns null unless
 * at least clicks and impressions are found.
 */
export function parseReportMetrics(docText: string): ReportMetrics | null {
  const text = docText.replace(/\r\n?/g, "\n").replace(/\\([+\-*|])/g, "$1").replace(/\*\*/g, "");
  // Label, then a table separator (pipe, tab or line break), then the "Current" value.
  const cell = (label: string) =>
    text.match(new RegExp(`(?:^|[|\\t\\n])\\s*${label}\\s*(?:\\|\\s*|\\t|\\n\\s*)([\\d,]+(?:\\.\\d+)?)\\s*(%)?`, "im"));
  const num = (m: RegExpMatchArray | null) => (m ? Number(m[1].replace(/,/g, "")) : null);

  const clicks = num(cell("(?:Total )?clicks"));
  const impressions = num(cell("(?:Total )?impressions"));
  if (clicks === null || impressions === null) return null;
  const ctrPct = num(cell("(?:Average |Avg\\.? )?CTR"));
  const position = num(cell("(?:Avg\\.?|Average) position"));
  const periodLine = text.match(/current (?:reporting )?period[^\n]*/i)?.[0] ?? "";
  const period = parsePeriod(periodLine);
  // First two paragraphs (or bullets) of the "Executive summary" section.
  const summary = (text.match(/Executive summary[ \t]*\n([\s\S]*?)(?=\n[ \t]*(?:#|\*?Figure \d|Screenshot \d|(?:\d+\.\s*)?KPI comparison)|$)/i)?.[1] ?? "")
    .split("\n")
    .map((p) => p.replace(/^\s*[*•-]\s+/, "").replace(/_{3,}/g, "").replace(/\s+/g, " ").trim())
    .filter((p) => /[a-z0-9]/i.test(p))
    .slice(0, 2)
    .join(" ");
  return {
    periodStart: period?.[0] ?? null,
    periodEnd: period?.[1] ?? null,
    clicks: Math.round(clicks),
    impressions: Math.round(impressions),
    ctr: ctrPct === null ? (impressions ? clicks / impressions : null) : Math.round(ctrPct * 10) / 1000,
    position,
    summary: summary.slice(0, 2000),
  };
}

/**
 * Headline GSC metrics from a report document: the KPI table is read directly when present; otherwise
 * Claude structured outputs are used if ANTHROPIC_API_KEY is set. Returns null when neither works.
 */
export async function extractReportMetrics(docText: string): Promise<ReportMetrics | null> {
  const parsed = parseReportMetrics(docText);
  if (parsed) return parsed;
  const { ANTHROPIC_API_KEY, CLAUDE_MODEL } = env();
  if (!ANTHROPIC_API_KEY) return null;

  const client = new Anthropic({ apiKey: ANTHROPIC_API_KEY });
  const response = await client.messages.parse({
    model: CLAUDE_MODEL,
    max_tokens: 4000,
    output_config: { effort: "low", format: zodOutputFormat(MetricsSchema) },
    system:
      "You extract headline metrics from Google Search Console report documents. Use only figures for the current reporting period stated in the document. Use null for anything the document does not state; never estimate.",
    messages: [{ role: "user", content: `<report>\n${docText}\n</report>` }],
  });

  if (response.stop_reason === "refusal") return null;
  return response.parsed_output ?? null;
}
