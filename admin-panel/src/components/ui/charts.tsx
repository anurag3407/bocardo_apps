'use client';

import { useState, type ReactNode } from 'react';

/**
 * Dependency-free single-series charts for the console. One hue (brand, sky in dark mode),
 * thin rounded marks anchored to the baseline, a recessive grid, and a hover tooltip on every
 * mark. Identity never relies on color: each chart has a title and its values in a tooltip/table.
 */

interface Datum {
  label: string;
  value: number;
  /** Full tooltip text; defaults to "label: value". */
  tip?: ReactNode;
}

const niceMax = (max: number) => {
  if (max <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(max));
  const n = max / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow;
};

export function BarChart({
  data,
  height = 180,
  format = (v: number) => v.toLocaleString('en-IN'),
  labelEvery = 1,
  ariaLabel,
}: {
  data: Datum[];
  height?: number;
  format?: (v: number) => string;
  /** Show every Nth x label to avoid collisions on long ranges. */
  labelEvery?: number;
  ariaLabel: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const max = niceMax(Math.max(0, ...data.map((d) => d.value)));
  const ticks = [0, max / 2, max];

  return (
    <figure className="relative" aria-label={ariaLabel}>
      <div className="flex gap-2">
        <div className="flex flex-col justify-between pb-5 text-right text-[10px] tabular-nums text-subtle" style={{ height }}>
          {[...ticks].reverse().map((t) => (
            <span key={t}>{format(t)}</span>
          ))}
        </div>
        <div className="relative flex-1">
          {/* recessive grid */}
          <div className="pointer-events-none absolute inset-x-0 top-0 flex flex-col justify-between" style={{ height: height - 20 }}>
            {ticks.map((t) => (
              <div key={t} className="border-t border-dashed border-border" />
            ))}
          </div>
          <div className="relative flex items-end gap-[2px]" style={{ height: height - 20 }} onMouseLeave={() => setHover(null)}>
            {data.map((d, i) => {
              const h = max ? (d.value / max) * (height - 20) : 0;
              return (
                <div
                  key={d.label}
                  className="group relative flex h-full flex-1 cursor-default items-end"
                  onMouseEnter={() => setHover(i)}
                  role="img"
                  aria-label={`${d.label}: ${format(d.value)}`}>
                  <div
                    className={`w-full rounded-t-[4px] transition-colors ${hover === i ? 'bg-brand-text' : 'bg-brand dark:bg-sky'}`}
                    style={{ height: Math.max(d.value > 0 ? 2 : 0, h) }}
                  />
                </div>
              );
            })}
          </div>
          <div className="mt-1 flex gap-[2px] text-[10px] text-subtle">
            {data.map((d, i) => (
              <span key={d.label} className="flex-1 truncate text-center">
                {i % labelEvery === 0 ? d.label : ''}
              </span>
            ))}
          </div>
          {hover !== null && data[hover] ? (
            <div
              className="pointer-events-none absolute -top-2 z-10 -translate-x-1/2 -translate-y-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs shadow-card"
              style={{ left: `${((hover + 0.5) / data.length) * 100}%` }}>
              {data[hover].tip ?? (
                <>
                  <div className="font-semibold">{data[hover].label}</div>
                  <div className="tabular-nums text-muted">{format(data[hover].value)}</div>
                </>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </figure>
  );
}

/** Ranked horizontal bars: label left, value right, bar length = share of the top item. */
export function RankBars({ rows, format = (v: number) => v.toLocaleString('en-IN') }: { rows: { label: ReactNode; sub?: ReactNode; value: number }[]; format?: (v: number) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length) return <p className="py-6 text-center text-sm text-muted">No data for this period yet</p>;
  return (
    <ol className="flex flex-col gap-3">
      {rows.map((r, i) => (
        <li key={i} className="grid grid-cols-[1.25rem_1fr_auto] items-center gap-x-3 gap-y-1">
          <span className="text-xs font-bold tabular-nums text-subtle">{i + 1}</span>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold">{r.label}</div>
            {r.sub ? <div className="truncate text-xs text-muted">{r.sub}</div> : null}
          </div>
          <span className="text-sm font-bold tabular-nums">{format(r.value)}</span>
          <span />
          <div className="col-span-2 h-1.5 overflow-hidden rounded-full bg-surface-2">
            <div className="h-full rounded-full bg-brand dark:bg-sky" style={{ width: `${(r.value / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Small change indicator vs the previous period. `goodWhenUp=false` for metrics like cancellations. */
export function Delta({ current, previous, goodWhenUp = true }: { current: number; previous: number; goodWhenUp?: boolean }) {
  if (!previous) return <span className="text-xs text-muted">no prior data</span>;
  const pct = ((current - previous) / previous) * 100;
  const up = pct >= 0;
  const good = up === goodWhenUp;
  return (
    <span className={`text-xs font-semibold ${Math.abs(pct) < 0.5 ? 'text-muted' : good ? 'text-success' : 'text-danger'}`}>
      {up ? '▲' : '▼'} {Math.abs(pct).toFixed(1)}% <span className="font-normal text-muted">vs previous</span>
    </span>
  );
}
