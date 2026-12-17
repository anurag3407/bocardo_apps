'use client';

import clsx from 'clsx';
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

/**
 * Dependency-free charts for the console.
 *
 * Rules (dataviz method): one hue per job; categorical slots in fixed order (viz-1 blue, viz-2
 * orange, viz-3 aqua); the previous period is always the muted gray; thin marks (bars <= 24px,
 * 4px rounded data-end, 2px lines); hairline solid grid; a legend for 2+ series; a tooltip on
 * every mark; a screen-reader table for every chart. Text never wears the series color.
 */

export type VizColor = 'viz-1' | 'viz-2' | 'viz-3' | 'muted';
const COLOR: Record<VizColor, string> = {
  'viz-1': 'var(--viz-1)',
  'viz-2': 'var(--viz-2)',
  'viz-3': 'var(--viz-3)',
  muted: 'var(--viz-muted)',
};

const defaultFormat = (v: number) => v.toLocaleString('en-IN');

/** Round axis maximum + evenly spaced ticks (0 / 50 / 100 …). */
export function niceTicks(max: number, count = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const raw = max / count;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? 10 * pow;
  const ticks: number[] = [];
  for (let t = 0; t <= max + step * 0.001; t += step) ticks.push(Math.round(t * 1e6) / 1e6);
  if (ticks[ticks.length - 1] < max) ticks.push(ticks[ticks.length - 1] + step);
  return ticks;
}

/** Element width via ResizeObserver (SVG charts draw in real pixels so strokes stay 2px). */
function useWidth<T extends HTMLElement>() {
  const [width, setWidth] = useState(0);
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: T | null) => {
    observer.current?.disconnect();
    if (!el) return;
    setWidth(el.getBoundingClientRect().width);
    observer.current = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.current.observe(el);
  }, []);
  return [ref, width] as const;
}

/** Tooltip that stays inside its chart: anchors left/center/right depending on x. */
function Tooltip({ x, width, top = 0, children }: { x: number; width: number; top?: number; children: ReactNode }) {
  const shift = x < 90 ? '0%' : x > width - 90 ? '-100%' : '-50%';
  return (
    <div
      role="status"
      className="pointer-events-none absolute z-20 min-w-32 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs shadow-card"
      style={{ left: x, top, transform: `translate(${shift}, calc(-100% - 8px))` }}>
      {children}
    </div>
  );
}

export function Legend({ items, className }: { items: { label: string; color: VizColor; dashed?: boolean }[]; className?: string }) {
  return (
    <ul className={clsx('flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted', className)}>
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5">
          {i.dashed ? (
            <svg width="16" height="8" aria-hidden>
              <line x1="0" y1="4" x2="16" y2="4" stroke={COLOR[i.color]} strokeWidth="2" strokeDasharray="4 3" strokeLinecap="round" />
            </svg>
          ) : (
            <span className="size-2.5 rounded-[3px]" style={{ background: COLOR[i.color] }} aria-hidden />
          )}
          {i.label}
        </li>
      ))}
    </ul>
  );
}

/** Screen-reader table: every chart's values, so nothing is color- or hover-only. */
function SrTable({ caption, head, rows }: { caption: string; head: string[]; rows: (string | number)[][] }) {
  return (
    <table className="sr-only">
      <caption>{caption}</caption>
      <thead>
        <tr>{head.map((h) => <th key={h}>{h}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>
        ))}
      </tbody>
    </table>
  );
}

// ── Line / area ─────────────────────────────────────────────────────────────

export interface LineSeries {
  label: string;
  values: (number | null)[];
  color?: VizColor;
  /** Comparison series (e.g. previous period): dashed, no area, no end dot. */
  dashed?: boolean;
}

export function LineChart({
  labels,
  series,
  height = 220,
  format = defaultFormat,
  axisFormat,
  area = true,
  ariaLabel,
  tipTitle,
  yMax,
  partialLast,
}: {
  labels: string[];
  series: LineSeries[];
  height?: number;
  format?: (v: number) => string;
  axisFormat?: (v: number) => string;
  /** 10% wash under the first series. */
  area?: boolean;
  ariaLabel: string;
  tipTitle?: (i: number) => ReactNode;
  /** Fixed axis maximum (e.g. 1 for rates). */
  yMax?: number;
  /** The last point is still accumulating (today): its segment is dashed and the tip says so. */
  partialLast?: boolean;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const clipId = useId();
  const n = labels.length;
  const all = series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const ticks = niceTicks(yMax ?? Math.max(0, ...all));
  const max = ticks[ticks.length - 1] || 1;
  const fmtAxis = axisFormat ?? format;
  const left = Math.max(28, Math.max(...ticks.map((t) => fmtAxis(t).length)) * 6.4 + 8);
  const right = 12;
  const top = 10;
  const bottom = 22;
  const plotW = Math.max(0, width - left - right);
  const plotH = height - top - bottom;
  const x = (i: number) => left + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const y = (v: number) => top + plotH - (v / max) * plotH;
  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(plotW / 64))));

  const path = (values: (number | null)[]) => {
    let d = '';
    let pen = false;
    values.forEach((v, i) => {
      if (v === null) {
        pen = false;
        return;
      }
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  const areaPath = (values: (number | null)[]) => {
    const pts = values.map((v, i) => (v === null ? null : ([x(i), y(v)] as const))).filter(Boolean) as (readonly [number, number])[];
    if (pts.length < 2) return '';
    return `M${pts[0][0]},${top + plotH}` + pts.map(([px, py]) => `L${px.toFixed(1)},${py.toFixed(1)}`).join('') + `L${pts[pts.length - 1][0]},${top + plotH}Z`;
  };

  /** Values without the still-accumulating last point (drawn separately, dashed). */
  const settled = (s: LineSeries) => (partialLast && n > 1 ? s.values.map((v, i) => (i === n - 1 ? null : v)) : s.values);

  const move = (clientX: number, rect: DOMRect) => {
    if (n === 0 || plotW <= 0) return;
    const i = Math.round(((clientX - rect.left - left) / plotW) * (n - 1));
    setHover(Math.max(0, Math.min(n - 1, i)));
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowRight') setHover((h) => Math.min(n - 1, (h ?? -1) + 1));
    else if (e.key === 'ArrowLeft') setHover((h) => Math.max(0, (h ?? n) - 1));
    else if (e.key === 'Escape') setHover(null);
    else return;
    e.preventDefault();
  };
  const primary = series.find((s) => !s.dashed) ?? series[0];
  const lastIdx = primary ? primary.values.findLastIndex((v) => v !== null) : -1;

  return (
    <figure className="relative" aria-label={ariaLabel}>
      {series.length > 1 ? <Legend className="mb-3" items={series.map((s) => ({ label: s.label, color: s.color ?? 'viz-1', dashed: s.dashed }))} /> : null}
      <div
        ref={ref}
        className="relative rounded-lg focus-visible:ring-2 focus-visible:ring-brand"
        style={{ height }}
        tabIndex={0}
        aria-label={`${ariaLabel}. Use arrow keys to read values.`}
        onKeyDown={onKey}
        onBlur={() => setHover(null)}>
        {width > 0 ? (
          <svg width={width} height={height} className="block overflow-visible" aria-hidden>
            <defs>
              <clipPath id={clipId}>
                <rect x={left} y={0} width={plotW} height={top + plotH} />
              </clipPath>
            </defs>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={left} x2={left + plotW} y1={y(t)} y2={y(t)} stroke="var(--viz-grid)" strokeWidth={1} />
                <text x={left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-subtle text-[10px] tabular-nums">
                  {fmtAxis(t)}
                </text>
              </g>
            ))}
            {labels.map((l, i) =>
              i % every === 0 || i === n - 1 ? (
                i !== n - 1 && n - 1 - i < every * 0.6 ? null : (
                  <text key={i} x={x(i)} y={height - 6} textAnchor={i === 0 && n > 1 ? 'start' : i === n - 1 && n > 1 ? 'end' : 'middle'} className="fill-subtle text-[10px]">
                    {l}
                  </text>
                )
              ) : null,
            )}
            <g clipPath={`url(#${clipId})`}>
              {area && primary ? <path d={areaPath(settled(primary))} fill={COLOR[primary.color ?? 'viz-1']} opacity={0.1} /> : null}
              {[...series].reverse().map((s) => (
                <g key={s.label}>
                  <path
                    d={path(s.dashed ? s.values : settled(s))}
                    fill="none"
                    stroke={COLOR[s.color ?? 'viz-1']}
                    strokeWidth={2}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    strokeDasharray={s.dashed ? '4 4' : undefined}
                  />
                  {partialLast && !s.dashed && n > 1 && s.values[n - 1] !== null && s.values[n - 2] !== null ? (
                    <path d={path(s.values.map((v, i) => (i >= n - 2 ? v : null)))} fill="none" stroke={COLOR[s.color ?? 'viz-1']} strokeWidth={2} strokeLinecap="round" strokeDasharray="2 4" />
                  ) : null}
                </g>
              ))}
            </g>
            {hover !== null ? <line x1={x(hover)} x2={x(hover)} y1={top} y2={top + plotH} stroke="var(--subtle)" strokeWidth={1} /> : null}
            {series.map((s) => {
              const i = hover ?? (s === primary ? lastIdx : -1);
              const v = i >= 0 ? s.values[i] : null;
              if (v === null || v === undefined || (hover === null && s.dashed)) return null;
              return <circle key={s.label} cx={x(i)} cy={y(v)} r={4} fill={COLOR[s.color ?? 'viz-1']} stroke="var(--surface)" strokeWidth={2} />;
            })}
          </svg>
        ) : null}
        <div
          className="absolute inset-0"
          style={{ left, right }}
          onMouseMove={(e) => move(e.clientX, e.currentTarget.parentElement!.getBoundingClientRect())}
          onMouseLeave={() => setHover(null)}
        />
        {hover !== null && width > 0 ? (
          <Tooltip x={x(hover)} width={width} top={top}>
            <div className="mb-1 font-semibold text-text">
              {tipTitle ? tipTitle(hover) : labels[hover]}
              {partialLast && hover === n - 1 ? <span className="ml-1 font-normal text-subtle">(so far)</span> : null}
            </div>
            {series.map((s) => (
              <div key={s.label} className="flex items-center justify-between gap-4 text-muted">
                <span className="flex items-center gap-1.5">
                  <span className="h-0.5 w-3 rounded" style={{ background: COLOR[s.color ?? 'viz-1'] }} aria-hidden />
                  {s.label}
                </span>
                <span className="font-semibold tabular-nums text-text">{s.values[hover] === null ? '—' : format(s.values[hover]!)}</span>
              </div>
            ))}
          </Tooltip>
        ) : null}
      </div>
      <SrTable caption={ariaLabel} head={['', ...series.map((s) => s.label)]} rows={labels.map((l, i) => [l, ...series.map((s) => (s.values[i] === null ? '—' : format(s.values[i]!)))])} />
    </figure>
  );
}

/** 12-ish point trend for stat tiles: current period in the accent, previous in muted gray. */
export function Sparkline({ values, previous, height = 36, color = 'viz-1' }: { values: number[]; previous?: number[]; height?: number; color?: VizColor }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const max = Math.max(1, ...values, ...(previous ?? []));
  const n = values.length;
  const pad = 4;
  const x = (i: number) => pad + (n <= 1 ? 0 : (i / (n - 1)) * (width - pad * 2));
  const y = (v: number) => pad + (height - pad * 2) * (1 - v / max);
  const d = (vs: number[]) => vs.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  return (
    <div ref={ref} style={{ height }} aria-hidden>
      {width > 0 && n > 1 ? (
        <svg width={width} height={height} className="block overflow-visible">
          {previous && previous.length === n ? <path d={d(previous)} fill="none" stroke={COLOR.muted} strokeWidth={1.5} strokeDasharray="3 3" /> : null}
          <path d={`${d(values)}L${x(n - 1)},${height}L${x(0)},${height}Z`} fill={COLOR[color]} opacity={0.1} />
          <path d={d(values)} fill="none" stroke={COLOR[color]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          <circle cx={x(n - 1)} cy={y(values[n - 1])} r={3} fill={COLOR[color]} stroke="var(--surface)" strokeWidth={2} />
        </svg>
      ) : null}
    </div>
  );
}

// ── Bars ────────────────────────────────────────────────────────────────────

interface Datum {
  label: string;
  value: number;
  /** Full tooltip content; defaults to label + value. */
  tip?: ReactNode;
}

/** Vertical columns from one baseline. Bars cap at 24px; the slot's leftover is air. */
export function BarChart({
  data,
  height = 180,
  format = defaultFormat,
  labelEvery = 1,
  ariaLabel,
  color = 'viz-1',
  highlight,
}: {
  data: Datum[];
  height?: number;
  format?: (v: number) => string;
  /** Show every Nth x label to avoid collisions on long ranges. */
  labelEvery?: number;
  ariaLabel: string;
  color?: VizColor;
  /** Index drawn in the accent while the rest recede (e.g. "now"). */
  highlight?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const ticks = niceTicks(Math.max(0, ...data.map((d) => d.value)), 3);
  const max = ticks[ticks.length - 1] || 1;
  const plotH = height - 20;
  const axisW = Math.max(24, Math.max(...ticks.map((t) => format(t).length)) * 6.4 + 6);
  const slot = data.length ? (width - axisW) / data.length : 0;

  return (
    <figure className="relative" aria-label={ariaLabel}>
      <div ref={ref} className="relative flex" style={{ height }}>
        <div className="relative shrink-0" style={{ width: axisW, height: plotH }}>
          {ticks.map((t) => (
            <span key={t} className="absolute right-2 -translate-y-1/2 text-[10px] tabular-nums text-subtle" style={{ top: plotH - (t / max) * plotH }}>
              {format(t)}
            </span>
          ))}
        </div>
        <div className="relative flex-1">
          {ticks.map((t) => (
            <div key={t} className="pointer-events-none absolute inset-x-0 border-t border-viz-grid" style={{ top: plotH - (t / max) * plotH }} />
          ))}
          <div className="absolute inset-x-0 top-0 flex items-end" style={{ height: plotH }} onMouseLeave={() => setHover(null)}>
            {data.map((d, i) => {
              const h = (d.value / max) * plotH;
              const dim = (highlight !== undefined && highlight !== i) || (hover !== null && hover !== i);
              return (
                <button
                  type="button"
                  key={`${d.label}-${i}`}
                  className="group relative flex h-full flex-1 cursor-default items-end justify-center px-px outline-none"
                  onMouseEnter={() => setHover(i)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                  aria-label={`${d.label}: ${format(d.value)}`}>
                  <span
                    className="block w-full max-w-6 rounded-t-[4px] transition-opacity"
                    style={{ height: Math.max(d.value > 0 ? 2 : 0, h), background: COLOR[color], opacity: dim ? 0.45 : 1 }}
                  />
                </button>
              );
            })}
          </div>
          <div className="absolute inset-x-0 flex text-[10px] text-subtle" style={{ top: plotH + 4 }}>
            {data.map((d, i) => (
              <span key={`${d.label}-${i}`} className="flex-1 truncate text-center">
                {i % labelEvery === 0 ? d.label : ''}
              </span>
            ))}
          </div>
          {hover !== null && data[hover] ? (
            <Tooltip x={(hover + 0.5) * slot} width={width - axisW} top={plotH - (data[hover].value / max) * plotH}>
              {data[hover].tip ?? (
                <>
                  <div className="font-semibold text-text">{data[hover].label}</div>
                  <div className="tabular-nums text-muted">{format(data[hover].value)}</div>
                </>
              )}
            </Tooltip>
          ) : null}
        </div>
      </div>
      <SrTable caption={ariaLabel} head={['', 'Value']} rows={data.map((d) => [d.label, format(d.value)])} />
    </figure>
  );
}

/** Stacked columns (e.g. new vs returning). 2px surface gap between segments. */
export function StackedBars({
  labels,
  series,
  height = 200,
  format = defaultFormat,
  ariaLabel,
}: {
  labels: string[];
  series: { label: string; values: number[]; color: VizColor }[];
  height?: number;
  format?: (v: number) => string;
  ariaLabel: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const totals = labels.map((_, i) => series.reduce((a, s) => a + (s.values[i] ?? 0), 0));
  const ticks = niceTicks(Math.max(0, ...totals), 3);
  const max = ticks[ticks.length - 1] || 1;
  const plotH = height - 20;
  const axisW = Math.max(24, Math.max(...ticks.map((t) => format(t).length)) * 6.4 + 6);
  const slot = labels.length ? (width - axisW) / labels.length : 0;
  const every = Math.max(1, Math.ceil(labels.length / Math.max(1, Math.floor((width - axisW) / 56))));

  return (
    <figure className="relative" aria-label={ariaLabel}>
      <Legend className="mb-3" items={series.map((s) => ({ label: s.label, color: s.color }))} />
      <div ref={ref} className="relative flex" style={{ height }}>
        <div className="relative shrink-0" style={{ width: axisW, height: plotH }}>
          {ticks.map((t) => (
            <span key={t} className="absolute right-2 -translate-y-1/2 text-[10px] tabular-nums text-subtle" style={{ top: plotH - (t / max) * plotH }}>
              {format(t)}
            </span>
          ))}
        </div>
        <div className="relative flex-1">
          {ticks.map((t) => (
            <div key={t} className="pointer-events-none absolute inset-x-0 border-t border-viz-grid" style={{ top: plotH - (t / max) * plotH }} />
          ))}
          <div className="absolute inset-x-0 top-0 flex items-end" style={{ height: plotH }} onMouseLeave={() => setHover(null)}>
            {labels.map((l, i) => (
              <button
                type="button"
                key={`${l}-${i}`}
                className="relative flex h-full flex-1 cursor-default flex-col-reverse items-center px-px outline-none"
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
                aria-label={`${l}: ${series.map((s) => `${s.label} ${format(s.values[i] ?? 0)}`).join(', ')}`}>
                {series.map((s, si) => {
                  const v = s.values[i] ?? 0;
                  if (!v) return null;
                  const isTop = series.slice(si + 1).every((o) => !(o.values[i] ?? 0));
                  return (
                    <span
                      key={s.label}
                      className={clsx('block w-full max-w-6 transition-opacity', isTop && 'rounded-t-[4px]')}
                      style={{
                        height: Math.max(2, (v / max) * plotH - (si > 0 ? 2 : 0)),
                        marginBottom: si > 0 ? 2 : 0,
                        background: COLOR[s.color],
                        opacity: hover !== null && hover !== i ? 0.45 : 1,
                      }}
                    />
                  );
                })}
              </button>
            ))}
          </div>
          <div className="absolute inset-x-0 flex text-[10px] text-subtle" style={{ top: plotH + 4 }}>
            {labels.map((l, i) => (
              <span key={`${l}-${i}`} className="flex-1 truncate text-center">
                {i % every === 0 ? l : ''}
              </span>
            ))}
          </div>
          {hover !== null ? (
            <Tooltip x={(hover + 0.5) * slot} width={width - axisW} top={plotH - (totals[hover] / max) * plotH}>
              <div className="mb-1 font-semibold text-text">{labels[hover]}</div>
              {[...series].reverse().map((s) => (
                <div key={s.label} className="flex items-center justify-between gap-4 text-muted">
                  <span className="flex items-center gap-1.5">
                    <span className="size-2 rounded-[2px]" style={{ background: COLOR[s.color] }} aria-hidden />
                    {s.label}
                  </span>
                  <span className="font-semibold tabular-nums text-text">{format(s.values[hover] ?? 0)}</span>
                </div>
              ))}
            </Tooltip>
          ) : null}
        </div>
      </div>
      <SrTable caption={ariaLabel} head={['', ...series.map((s) => s.label)]} rows={labels.map((l, i) => [l, ...series.map((s) => format(s.values[i] ?? 0))])} />
    </figure>
  );
}

/** Ranked horizontal bars: label left, value right, bar length = share of the top item. */
export function RankBars({
  rows,
  format = defaultFormat,
  empty = 'No data for this period yet',
}: {
  rows: { label: ReactNode; sub?: ReactNode; value: number; href?: string }[];
  format?: (v: number) => string;
  empty?: string;
}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length) return <EmptyChart>{empty}</EmptyChart>;
  return (
    <ol className="flex flex-col gap-3">
      {rows.map((r, i) => {
        const body = (
          <>
            <span className="text-xs font-bold tabular-nums text-subtle">{i + 1}</span>
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold">{r.label}</div>
              {r.sub ? <div className="truncate text-xs text-muted">{r.sub}</div> : null}
            </div>
            <span className="text-sm font-bold tabular-nums">{format(r.value)}</span>
            <span />
            <div className="col-span-2 h-1.5 overflow-hidden rounded-full bg-surface-2">
              <div className="h-full rounded-full" style={{ width: `${(r.value / max) * 100}%`, background: COLOR['viz-1'] }} />
            </div>
          </>
        );
        return (
          <li key={i}>
            {r.href ? (
              <Link href={r.href} className="-mx-2 grid grid-cols-[1.25rem_1fr_auto] items-center gap-x-3 gap-y-1 rounded-lg px-2 py-1 transition hover:bg-surface-2">
                {body}
              </Link>
            ) : (
              <div className="grid grid-cols-[1.25rem_1fr_auto] items-center gap-x-3 gap-y-1">{body}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

// ── Composition, flow, intensity ────────────────────────────────────────────

/** One whole split into parts (tall segmented bar): labels inside blocks that fit, legend below. */
export function SegmentedBar({
  parts,
  format = defaultFormat,
  ariaLabel,
}: {
  parts: { label: string; value: number; color: VizColor }[];
  format?: (v: number) => string;
  ariaLabel: string;
}) {
  const total = parts.reduce((a, p) => a + Math.max(0, p.value), 0);
  const [hover, setHover] = useState<number | null>(null);
  if (!total) return <EmptyChart>No data for this period yet</EmptyChart>;
  return (
    <figure aria-label={ariaLabel}>
      <div className="relative flex h-7 gap-[2px]" onMouseLeave={() => setHover(null)}>
        {parts.map((p, i) => {
          const share = p.value / total;
          if (share <= 0) return null;
          return (
            <button
              type="button"
              key={p.label}
              className="flex h-full min-w-[3px] cursor-default items-center overflow-hidden rounded-[4px] px-2 text-[11px] font-bold outline-none transition-opacity"
              style={{ flexGrow: share, flexBasis: 0, background: COLOR[p.color], color: p.color === 'viz-1' ? '#fff' : '#0b1b26', opacity: hover !== null && hover !== i ? 0.55 : 1 }}
              onMouseEnter={() => setHover(i)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
              aria-label={`${p.label}: ${format(p.value)} (${Math.round(share * 100)}%)`}>
              {share >= 0.12 ? `${Math.round(share * 100)}%` : ''}
            </button>
          );
        })}
      </div>
      <ul className="mt-3 grid gap-1.5 text-xs">
        {parts.map((p, i) => (
          <li key={p.label} className={clsx('flex items-center justify-between gap-3 rounded-md px-1 py-0.5', hover === i && 'bg-surface-2')}>
            <span className="flex items-center gap-1.5 text-muted">
              <span className="size-2.5 rounded-[3px]" style={{ background: COLOR[p.color] }} aria-hidden />
              {p.label}
            </span>
            <span className="font-semibold tabular-nums">
              {format(p.value)} <span className="font-normal text-subtle">· {Math.round((p.value / total) * 100)}%</span>
            </span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

/** Pipeline funnel: bar length = share of the first step; step-to-step conversion beside it. */
export function Funnel({ steps, format = defaultFormat }: { steps: { label: string; value: number }[]; format?: (v: number) => string }) {
  const first = steps[0]?.value ?? 0;
  if (!first) return <EmptyChart>No orders in this period yet</EmptyChart>;
  return (
    <ol className="flex flex-col gap-2.5">
      {steps.map((s, i) => {
        const prev = i ? steps[i - 1].value : s.value;
        const conv = prev ? s.value / prev : 0;
        const drop = i > 0 && conv < 0.9;
        return (
          <li key={s.label} className="grid grid-cols-[7.5rem_1fr_4.5rem] items-center gap-3 text-sm">
            <span className="truncate font-semibold">{s.label}</span>
            <div className="h-6 rounded-[4px] bg-surface-2">
              <div
                className="flex h-full items-center justify-end rounded-[4px] pr-2 text-[11px] font-bold text-white"
                style={{ width: `${Math.max(2, (s.value / first) * 100)}%`, background: COLOR['viz-1'] }}>
                {s.value / first >= 0.18 ? format(s.value) : ''}
              </div>
            </div>
            <span className={clsx('text-right text-xs tabular-nums', drop ? 'font-semibold text-danger' : 'text-muted')}>
              {i === 0 ? format(s.value) : `${(conv * 100).toFixed(conv >= 0.995 ? 0 : 1)}%`}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** Intensity fill: surface → accent in OKLab, so it is one hue light→dark in both themes. */
export const intensity = (t: number) => `color-mix(in oklab, var(--viz-1) ${Math.round(8 + Math.max(0, Math.min(1, t)) * 92)}%, var(--surface))`;

/** Rows × columns of cells shaded by value (weekday × hour, cohorts). */
export function Heatmap({
  rows,
  cols,
  values,
  format = defaultFormat,
  colLabelEvery = 1,
  ariaLabel,
  cellTip,
}: {
  rows: string[];
  cols: string[];
  values: number[][];
  format?: (v: number) => string;
  colLabelEvery?: number;
  ariaLabel: string;
  cellTip?: (r: number, c: number) => ReactNode;
}) {
  const [hover, setHover] = useState<[number, number] | null>(null);
  const max = Math.max(1, ...values.flat());
  return (
    <figure aria-label={ariaLabel} className="relative">
      <div className="grid gap-[2px]" style={{ gridTemplateColumns: `2.5rem repeat(${cols.length}, minmax(0, 1fr))` }} onMouseLeave={() => setHover(null)}>
        {values.map((row, r) => (
          <div key={rows[r]} className="contents">
            <div className="flex items-center text-[11px] text-muted">{rows[r]}</div>
            {row.map((v, c) => (
              <button
                type="button"
                key={c}
                className={clsx('relative h-6 cursor-default rounded-[3px] outline-none ring-text/70 focus-visible:ring-2', hover?.[0] === r && hover?.[1] === c && 'ring-2')}
                style={{ background: v ? intensity(v / max) : 'var(--surface-2)' }}
                onMouseEnter={() => setHover([r, c])}
                onFocus={() => setHover([r, c])}
                onBlur={() => setHover(null)}
                aria-label={`${rows[r]} ${cols[c]}: ${format(v)}`}>
                {hover?.[0] === r && hover?.[1] === c ? (
                  <span className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-2 -translate-x-1/2 whitespace-nowrap rounded-lg border border-border bg-surface px-2.5 py-1.5 text-left text-xs shadow-card">
                    {cellTip ? cellTip(r, c) : (
                      <>
                        <span className="block font-semibold text-text">{rows[r]} · {cols[c]}</span>
                        <span className="block tabular-nums text-muted">{format(v)}</span>
                      </>
                    )}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        ))}
        <div />
        {cols.map((c, i) => (
          <div key={c} className="pt-1 text-center text-[10px] text-subtle">
            {i % colLabelEvery === 0 ? c : ''}
          </div>
        ))}
      </div>
      <div className="mt-3 flex items-center justify-end gap-2 text-[10px] text-subtle">
        Fewer
        <span className="flex gap-[2px]">
          {[0.05, 0.25, 0.5, 0.75, 1].map((t) => (
            <span key={t} className="h-2.5 w-5 rounded-[2px]" style={{ background: intensity(t) }} />
          ))}
        </span>
        More
      </div>
    </figure>
  );
}

/** Thin progress meter; the track is a lighter step of the fill's own hue. */
export function Meter({ value, tone = 'brand', label }: { value: number; tone?: 'brand' | 'success' | 'warning' | 'danger'; label: string }) {
  const fill = { brand: 'var(--viz-1)', success: 'var(--success)', warning: 'var(--warning)', danger: 'var(--danger)' }[tone];
  return (
    <div className="h-2 overflow-hidden rounded-full" style={{ background: `color-mix(in oklab, ${fill} 16%, var(--surface))` }} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)} aria-label={label}>
      <div className="h-full rounded-full transition-[width]" style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%`, background: fill }} />
    </div>
  );
}

export function EmptyChart({ children }: { children: ReactNode }) {
  return <p className="py-8 text-center text-sm text-muted">{children}</p>;
}

// ── Figures ─────────────────────────────────────────────────────────────────

/** Change vs the previous period. `goodWhenUp=false` for costs, cancellations, minutes. */
export function Delta({
  current,
  previous,
  goodWhenUp = true,
  mode = 'percent',
  suffix = 'vs previous',
}: {
  current: number | null;
  previous: number | null;
  goodWhenUp?: boolean;
  /** `points` for rates: shows the difference in percentage points. */
  mode?: 'percent' | 'points';
  suffix?: string;
}) {
  if (current === null || previous === null || (mode === 'percent' && previous <= 0)) {
    return <span className="text-xs text-subtle">no prior data</span>;
  }
  const diff = mode === 'percent' ? ((current - previous) / previous) * 100 : (current - previous) * 100;
  const flat = Math.abs(diff) < 0.5;
  const up = diff > 0;
  const good = up === goodWhenUp;
  const Icon = flat ? Minus : up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className="inline-flex flex-wrap items-center gap-1 text-xs">
      <span className={clsx('inline-flex items-center gap-0.5 rounded-md px-1 py-0.5 font-semibold tabular-nums', flat ? 'bg-surface-2 text-muted' : good ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger')}>
        <Icon className="size-3" aria-hidden />
        {Math.abs(diff).toFixed(1)}
        {mode === 'percent' ? '%' : ' pts'}
        <span className="sr-only">{flat ? 'flat' : up ? 'up' : 'down'}</span>
      </span>
      <span className="text-subtle">{suffix}</span>
    </span>
  );
}

/** Stat tile: label · value · delta vs a named period · sparkline. */
export function KpiTile({
  label,
  value,
  delta,
  spark,
  sparkPrevious,
  hint,
  href,
  icon,
  tone,
}: {
  label: string;
  value: ReactNode;
  delta?: ReactNode;
  spark?: number[];
  sparkPrevious?: number[];
  hint?: ReactNode;
  href?: string;
  icon?: ReactNode;
  tone?: 'danger' | 'warning' | 'success';
}) {
  const body = (
    <div
      className={clsx(
        'group flex h-full min-w-0 flex-col gap-1 rounded-2xl border bg-surface p-4 shadow-card transition',
        tone === 'danger' ? 'border-danger/40' : tone === 'warning' ? 'border-warning/40' : 'border-border',
        href && 'hover:border-brand/40 hover:shadow-md',
      )}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-muted">{label}</span>
        {icon ? (
          <span
            className={clsx(
              'grid size-7 place-items-center rounded-lg [&>svg]:size-3.5',
              tone === 'danger' ? 'bg-danger-soft text-danger' : tone === 'warning' ? 'bg-warning-soft text-warning' : tone === 'success' ? 'bg-success-soft text-success' : 'bg-brand-soft text-brand-text',
            )}>
            {icon}
          </span>
        ) : null}
      </div>
      <div className={clsx('break-words text-[clamp(1.25rem,2.1vw,1.625rem)] font-extrabold leading-tight tracking-tight', tone === 'danger' && 'text-danger')}>{value}</div>
      {delta ? <div>{delta}</div> : null}
      {hint ? <div className="text-xs text-muted">{hint}</div> : null}
      {spark && spark.length > 1 ? (
        <div className="mt-auto pt-2">
          <Sparkline values={spark} previous={sparkPrevious} />
        </div>
      ) : null}
    </div>
  );
  return href ? (
    <Link href={href} className="block h-full rounded-2xl">
      {body}
    </Link>
  ) : (
    body
  );
}

export function KpiSkeleton({ spark = true }: { spark?: boolean }) {
  return (
    <div className="flex flex-col gap-2 rounded-2xl border border-border bg-surface p-4 shadow-card">
      <div className="h-3.5 w-24 animate-pulse rounded bg-surface-2" />
      <div className="h-7 w-28 max-w-full animate-pulse rounded bg-surface-2" />
      <div className="h-3 w-20 animate-pulse rounded bg-surface-2" />
      {spark ? <div className="mt-2 h-9 animate-pulse rounded bg-surface-2" /> : null}
    </div>
  );
}

export function ChartSkeleton({ height = 220 }: { height?: number }) {
  return <div className="animate-pulse rounded-xl bg-surface-2" style={{ height }} />;
}
