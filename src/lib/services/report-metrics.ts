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

/**
 * Extracts headline GSC metrics from a report document with Claude structured outputs.
 * Returns null when Claude is not configured, so Drive sync still works without it.
 */
export async function extractReportMetrics(docText: string): Promise<ReportMetrics | null> {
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
