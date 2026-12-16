"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, CircleDot, XCircle } from "lucide-react";

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

function niceMax(v: number) {
  if (v <= 4) return 4;
  const pow = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * pow >= v) return m * pow;
  return 10 * pow;
}

const shortDay = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

// ---------------- Runs per day: stacked columns ----------------

type DayBucket = { day: string; success: number; failed: number; other: number };

const SERIES = [
  { key: "success", label: "Success", color: "var(--good)", icon: CheckCircle2 },
  { key: "failed", label: "Failed", color: "var(--bad)", icon: XCircle },
  { key: "other", label: "Other (running, warning, queued)", color: "var(--subtle)", icon: CircleDot },
] as const;

export function RunsChart({ data }: { data: DayBucket[] }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const height = 200;
  const pad = { top: 12, right: 8, bottom: 26, left: 32 };
  const innerW = Math.max(0, width - pad.left - pad.right);
  const innerH = height - pad.top - pad.bottom;
  const max = niceMax(Math.max(1, ...data.map((d) => d.success + d.failed + d.other)));
  const band = data.length ? innerW / data.length : 0;
  const barW = Math.min(24, band * 0.6);
  const y = (v: number) => pad.top + innerH - (v / max) * innerH;
  const ticks = [0, max / 2, max];
  const hovered = hover !== null ? data[hover] : null;

  return (
    <div>
      <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted" aria-label="Legend">
        {SERIES.map((s) => (
          <li key={s.key} className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm" style={{ background: s.color }} aria-hidden />
            {s.label}
          </li>
        ))}
      </ul>
      <div ref={ref} className="relative [contain:inline-size]" onMouseLeave={() => setHover(null)}>
        {width > 0 ? (
          <svg width={width} height={height} role="img" aria-label="Automation runs per day, last 14 days">
            {ticks.map((t) => (
              <g key={t}>
                <line x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--axis)" : "var(--grid)"} strokeWidth={1} />
                <text x={pad.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="tabular fill-[var(--muted)] text-[10px]">
                  {Math.round(t)}
                </text>
              </g>
            ))}
            {data.map((d, i) => {
              const cx = pad.left + band * i + band / 2;
              let acc = 0;
              const segs = SERIES.map((s) => {
                const v = d[s.key];
                const y0 = y(acc);
                acc += v;
                const y1 = y(acc);
                return { ...s, v, y0, y1 };
              }).filter((s) => s.v > 0);
              return (
                <g key={d.day}>
                  {hover === i ? (
                    <rect x={pad.left + band * i} y={pad.top} width={band} height={innerH} fill="var(--surface-2)" />
                  ) : null}
                  {segs.map((s, si) => {
                    const top = si === segs.length - 1;
                    const h = Math.max(0, s.y0 - s.y1 - (si > 0 ? 2 : 0));
                    const r = top ? Math.min(4, h / 2, barW / 2) : 0;
                    const x0 = cx - barW / 2;
                    const yTop = s.y1;
                    const yBot = s.y1 + h;
                    // 4px rounded data-end on the top segment, square at the baseline; 2px gap between segments.
                    const path = `M${x0},${yBot} L${x0},${yTop + r} Q${x0},${yTop} ${x0 + r},${yTop} L${x0 + barW - r},${yTop} Q${x0 + barW},${yTop} ${x0 + barW},${yTop + r} L${x0 + barW},${yBot} Z`;
                    return <path key={s.key} d={path} fill={s.color} />;
                  })}
                  {(i % Math.ceil(data.length / 7) === 0 || i === data.length - 1) && (
                    <text x={cx} y={height - 8} textAnchor="middle" className="fill-[var(--muted)] text-[10px]">
                      {shortDay(d.day)}
                    </text>
                  )}
                  <rect
                    x={pad.left + band * i}
                    y={pad.top}
                    width={band}
                    height={innerH}
                    fill="transparent"
                    onMouseEnter={() => setHover(i)}
                    onFocus={() => setHover(i)}
                    tabIndex={0}
                    aria-label={`${shortDay(d.day)}: ${d.success} success, ${d.failed} failed, ${d.other} other`}
                  />
                </g>
              );
            })}
          </svg>
        ) : (
          <div style={{ height }} />
        )}
        {hovered && hover !== null ? (
          <div
            className="pointer-events-none absolute top-0 z-10 min-w-40 rounded-lg border border-border bg-surface px-3 py-2 text-xs shadow-lg"
            style={{
              left: Math.min(Math.max(0, pad.left + band * hover + band / 2 - 80), Math.max(0, width - 168)),
            }}
          >
            <div className="mb-1 font-medium text-fg">{shortDay(hovered.day)}</div>
            {SERIES.map((s) => (
              <div key={s.key} className="flex items-center justify-between gap-4 text-muted">
                <span className="inline-flex items-center gap-1.5">
                  <s.icon className="size-3" style={{ color: s.color }} aria-hidden />
                  {s.key === "other" ? "Other" : s.label}
                </span>
                <span className="tabular font-medium text-fg">{hovered[s.key]}</span>
              </div>
            ))}
          </div>
        ) : null}
      </div>
      <details className="mt-2 text-xs text-muted">
        <summary className="cursor-pointer select-none hover:text-fg">Data table</summary>
        <table className="tabular mt-2 w-full text-left">
          <thead>
            <tr className="text-subtle">
              <th className="py-1 font-medium">Day</th>
              <th className="py-1 font-medium">Success</th>
              <th className="py-1 font-medium">Failed</th>
              <th className="py-1 font-medium">Other</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.day} className="border-t border-border">
                <td className="py-1">{shortDay(d.day)}</td>
                <td className="py-1">{d.success}</td>
                <td className="py-1">{d.failed}</td>
                <td className="py-1">{d.other}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

// ---------------- Single-series trend line ----------------

export function TrendChart({
  points,
  label,
  format = (v) => v.toLocaleString("en-US"),
  invert = false,
}: {
  points: { x: string; y: number }[];
  label: string;
  format?: (v: number) => string;
  /** For metrics where lower is better (average position): draw the axis upside down. */
  invert?: boolean;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const height = 160;
  const pad = { top: 14, right: 40, bottom: 24, left: 40 };
  const innerW = Math.max(0, width - pad.left - pad.right);
  const innerH = height - pad.top - pad.bottom;
  const ys = points.map((p) => p.y);
  const max = niceMax(Math.max(...ys, 1));
  const min = invert ? Math.max(0, Math.floor(Math.min(...ys) - 1)) : 0;
  const top = invert ? Math.ceil(Math.max(...ys) + 1) : max;
  const x = (i: number) => pad.left + (points.length === 1 ? innerW / 2 : (i / (points.length - 1)) * innerW);
  const y = (v: number) => {
    const t = (v - min) / (top - min || 1);
    return invert ? pad.top + t * innerH : pad.top + innerH - t * innerH;
  };
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(i)},${y(p.y)}`).join(" ");
  const area = `${d} L${x(points.length - 1)},${pad.top + innerH} L${x(0)},${pad.top + innerH} Z`;
  const ticks = invert ? [min, Math.round((min + top) / 2), top] : [0, max / 2, max];
  const last = points.length - 1;

  return (
    <div ref={ref} className="relative [contain:inline-size]" onMouseLeave={() => setHover(null)}>
      {width > 0 ? (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={label}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const px = e.clientX - rect.left;
            let best = 0;
            points.forEach((_, i) => {
              if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i;
            });
            setHover(best);
          }}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} stroke="var(--grid)" strokeWidth={1} />
              <text x={pad.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="tabular fill-[var(--muted)] text-[10px]">
                {format(t)}
              </text>
            </g>
          ))}
          {!invert && <path d={area} fill="var(--series-1)" opacity={0.1} />}
          <path d={d} fill="none" stroke="var(--series-1)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {hover !== null ? (
            <line x1={x(hover)} x2={x(hover)} y1={pad.top} y2={pad.top + innerH} stroke="var(--axis)" strokeWidth={1} />
          ) : null}
          {points.map((p, i) => (
            <circle
              key={p.x}
              cx={x(i)}
              cy={y(p.y)}
              r={hover === i || i === last ? 4.5 : 3}
              fill="var(--series-1)"
              stroke="var(--surface)"
              strokeWidth={2}
            />
          ))}
          <text x={x(last) + 8} y={y(points[last].y)} dy="0.32em" className="tabular fill-[var(--text)] text-[11px] font-medium">
            {format(points[last].y)}
          </text>
          {[0, last].filter((v, i, a) => a.indexOf(v) === i).map((i) => (
            <text key={i} x={x(i)} y={height - 6} textAnchor={i === 0 && last > 0 ? "start" : "end"} className="fill-[var(--muted)] text-[10px]">
              {shortDay(points[i].x)}
            </text>
          ))}
        </svg>
      ) : (
        <div style={{ height }} />
      )}
      {hover !== null ? (
        <div
          className="pointer-events-none absolute top-0 z-10 rounded-lg border border-border bg-surface px-3 py-1.5 text-xs shadow-lg"
          style={{ left: Math.min(Math.max(0, x(hover) - 60), Math.max(0, width - 130)) }}
        >
          <div className="text-muted">{shortDay(points[hover].x)}</div>
          <div className="tabular font-medium text-fg">{format(points[hover].y)}</div>
        </div>
      ) : null}
    </div>
  );
}
