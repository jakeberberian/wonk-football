'use client';

import { useRef, useState, type ReactNode } from 'react';

/**
 * Small hand-built charts for the bookmaker's page. Each one carries a hover
 * tooltip, a legend when it has more than one series, and a table of the same
 * numbers for anyone who would rather read them.
 */

/** Series colours, dark surface, in fixed order. Checked with the palette validator. */
export const SERIES = ['#338ced', '#e76624', '#00a888', '#d28e05'] as const;
const GOOD = '#6fe0a6';
const BAD = '#ff8f8f';
const WARN = '#f5c862';
const INK = '#edf1f7';
const MUTED = '#9ba6b9';
const GRID = '#252e3d';
const SURFACE = '#171d28';

/** Whole dollars with a sign, so a loss never relies on colour alone. */
export const signed = (value: number): string => {
  const rounded = Math.round(Math.abs(value));
  if (rounded === 0) return '$0';
  return `${value < 0 ? '−' : '+'}$${rounded.toLocaleString('en-US')}`;
};
export const money = (value: number): string => `$${Math.round(value).toLocaleString('en-US')}`;
export const percent = (value: number, digits = 0): string => `${(value * 100).toFixed(digits)}%`;

interface TipState {
  x: number;
  y: number;
  lines: string[];
}

function useTip() {
  const box = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<TipState | null>(null);
  const show = (x: number, y: number, lines: string[]) => setTip({ x, y, lines });
  const at = (event: { clientX: number; clientY: number }, lines: string[]) => {
    const rect = box.current?.getBoundingClientRect();
    if (rect) show(event.clientX - rect.left, event.clientY - rect.top, lines);
  };
  const focus = (target: Element, lines: string[]) => {
    const rect = box.current?.getBoundingClientRect();
    const mark = target.getBoundingClientRect();
    if (rect) show(mark.left - rect.left + mark.width / 2, mark.top - rect.top, lines);
  };
  const node = tip && (
    <div
      role="status"
      className="pointer-events-none absolute z-10 max-w-52 rounded-lg border border-line bg-raised px-2.5 py-1.5 text-xs shadow-lg"
      style={{ left: Math.min(Math.max(tip.x, 70), 290), top: Math.max(tip.y - 8, 0), transform: 'translate(-50%, -100%)' }}
      data-tip
    >
      {tip.lines.map((line, i) => (
        <p key={i} className={i === 0 ? 'font-bold text-ink' : 'tabular-nums text-muted'}>
          {line}
        </p>
      ))}
    </div>
  );
  return { box, at, focus, hide: () => setTip(null), node };
}

export function Legend({ items }: { items: Array<{ label: string; color: string }> }) {
  return (
    <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted" data-legend>
      {items.map((item) => (
        <li key={item.label} className="flex items-center gap-1.5">
          <span aria-hidden className="inline-block size-2.5 rounded-sm" style={{ background: item.color }} />
          {item.label}
        </li>
      ))}
    </ul>
  );
}

export function DataTable({ caption, head, rows }: { caption: string; head: string[]; rows: ReactNode[][] }) {
  return (
    <details className="mt-2 text-xs">
      <summary className="min-h-9 cursor-pointer py-2 font-semibold text-muted">View as a table</summary>
      <div className="overflow-x-auto">
        <table className="w-full tabular-nums">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              {head.map((h, i) => (
                <th key={h} scope="col" className={`py-1 font-semibold text-muted ${i === 0 ? 'text-left' : 'text-right'}`}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r} className="border-t border-line">
                {row.map((cell, i) => (
                  <td key={i} className={`py-1 ${i === 0 ? 'text-left' : 'text-right'}`}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

/** One chart's frame: a title that says what it shows, a line on how to read it. */
export function ChartCard({
  title,
  hint,
  children,
  id,
}: {
  title: string;
  hint?: ReactNode;
  children: ReactNode;
  id?: string;
}) {
  return (
    <section className="rounded-xl border border-line bg-card p-3" data-chart={id}>
      <h3 className="text-base font-extrabold leading-tight">{title}</h3>
      {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
      <div className="mt-2">{children}</div>
    </section>
  );
}

const W = 360;

/** How the book could finish: a count of the simulated outcomes, by result. */
export function Histogram({
  bins,
  draws,
  expected,
  height = 170,
}: {
  bins: Array<{ from: number; to: number; count: number }>;
  draws: number;
  expected: number;
  height?: number;
}) {
  const tip = useTip();
  const left = 6;
  const right = 6;
  const top = 18;
  const bottom = 26;
  const lo = bins[0]?.from ?? 0;
  const hi = bins[bins.length - 1]?.to ?? 1;
  const span = hi - lo || 1;
  const x = (v: number) => left + ((v - lo) / span) * (W - left - right);
  const peak = Math.max(1, ...bins.map((b) => b.count));
  const plotH = height - top - bottom;
  const bw = (W - left - right) / bins.length;
  const ticks = [lo, ...(lo < 0 && hi > 0 ? [0] : []), hi];
  return (
    <div ref={tip.box} className="relative" onPointerLeave={tip.hide}>
      <svg viewBox={`0 0 ${W} ${height}`} className="block w-full" role="img" aria-label="How the book could finish, from the open bets">
        {bins.map((b, i) => {
          const h = (b.count / peak) * plotH;
          const mid = (b.from + b.to) / 2;
          const lines = [
            `${signed(b.from)} to ${signed(b.to)}`,
            `${percent(b.count / draws, 1)} of outcomes`,
            mid < 0 ? 'The book loses' : 'The book wins',
          ];
          return (
            <rect
              key={i}
              x={left + i * bw + 1}
              y={top + plotH - h}
              width={Math.max(bw - 2, 1)}
              height={Math.max(h, b.count ? 1 : 0)}
              rx={3}
              fill={mid < 0 ? BAD : GOOD}
              tabIndex={0}
              aria-label={lines.join(', ')}
              onPointerMove={(e) => tip.at(e, lines)}
              onFocus={(e) => tip.focus(e.currentTarget, lines)}
              onBlur={tip.hide}
            />
          );
        })}
        <line x1={left} x2={W - right} y1={top + plotH} y2={top + plotH} stroke={GRID} />
        {lo < 0 && hi > 0 && <line x1={x(0)} x2={x(0)} y1={top - 4} y2={top + plotH} stroke={MUTED} strokeWidth={1} />}
        <line x1={x(expected)} x2={x(expected)} y1={top - 4} y2={top + plotH} stroke={INK} strokeWidth={2} strokeDasharray="4 3" />
        <text x={x(expected)} y={10} fontSize={11} fill={INK} textAnchor={x(expected) > W / 2 ? 'end' : 'start'} dx={x(expected) > W / 2 ? -4 : 4}>
          Average {signed(expected)}
        </text>
        {ticks.map((t, i) => (
          <text
            key={i}
            x={Math.min(Math.max(x(t), 22), W - 22)}
            y={height - 8}
            fontSize={11}
            fill={MUTED}
            textAnchor="middle"
          >
            {t === 0 ? '$0' : signed(t)}
          </text>
        ))}
      </svg>
      {tip.node}
    </div>
  );
}

/** How much of its limit a pool has used, as a bar with the points where prices shorten and the line goes down. */
export function LimitBar({ used, shortenFrom, dangerAt }: { used: number; shortenFrom: number; dangerAt: number }) {
  const fill = Math.min(used, 1);
  const color = used >= dangerAt ? BAD : used >= shortenFrom ? WARN : SERIES[0];
  return (
    <div className="relative h-3 w-full rounded-full bg-raised" aria-hidden>
      <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${fill * 100}%`, background: color }} />
      <span className="absolute inset-y-[-2px] w-0.5 bg-ink/60" style={{ left: `${shortenFrom * 100}%` }} />
      <span className="absolute inset-y-[-2px] w-0.5 bg-ink/60" style={{ left: `${dangerAt * 100}%` }} />
    </div>
  );
}

export interface DayColumn {
  label: string;
  values: number[];
}

/** Stacked columns, one per day, one segment per kind of bet. */
export function StackedColumns({
  columns,
  names,
  height = 170,
}: {
  columns: DayColumn[];
  names: string[];
  height?: number;
}) {
  const tip = useTip();
  const left = 44;
  const right = 6;
  const top = 8;
  const bottom = 24;
  const max = Math.max(1, ...columns.map((c) => c.values.reduce((a, b) => a + b, 0)));
  const nice = niceCeil(max);
  const plotH = height - top - bottom;
  const slot = (W - left - right) / Math.max(columns.length, 1);
  const bw = Math.min(slot - 6, 44);
  const every = Math.ceil(columns.length / 6);
  return (
    <div ref={tip.box} className="relative" onPointerLeave={tip.hide}>
      <svg viewBox={`0 0 ${W} ${height}`} className="block w-full" role="img" aria-label="Money taken each day, by kind of bet">
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={left} x2={W - right} y1={top + plotH * (1 - f)} y2={top + plotH * (1 - f)} stroke={GRID} />
            <text x={left - 4} y={top + plotH * (1 - f) + 4} fontSize={11} fill={MUTED} textAnchor="end">
              {money(nice * f)}
            </text>
          </g>
        ))}
        {columns.map((c, i) => {
          const cx = left + slot * i + slot / 2;
          let y = top + plotH;
          const total = c.values.reduce((a, b) => a + b, 0);
          const lines = [c.label, ...c.values.map((v, k) => `${names[k]} ${money(v)}`), `Total ${money(total)}`];
          return (
            <g
              key={c.label}
              tabIndex={0}
              role="img"
              aria-label={lines.join(', ')}
              onPointerMove={(e) => tip.at(e, lines)}
              onFocus={(e) => tip.focus(e.currentTarget, lines)}
              onBlur={tip.hide}
            >
              <rect x={cx - slot / 2} y={top} width={slot} height={plotH} fill="transparent" />
              {c.values.map((v, k) => {
                const h = (v / nice) * plotH;
                y -= h;
                return h > 0 ? (
                  <rect key={k} x={cx - bw / 2} y={y} width={bw} height={Math.max(h - 2, 1)} rx={k === c.values.length - 1 ? 3 : 0} fill={SERIES[k % SERIES.length]} />
                ) : null;
              })}
              {i % every === 0 && (
                <text x={cx} y={height - 7} fontSize={11} fill={MUTED} textAnchor="middle">
                  {c.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {tip.node}
    </div>
  );
}

function niceCeil(value: number): number {
  const power = 10 ** Math.floor(Math.log10(value));
  const lead = value / power;
  const step = lead <= 1 ? 1 : lead <= 2 ? 2 : lead <= 5 ? 5 : 10;
  return step * power;
}

export interface ResultColumn {
  label: string;
  value: number;
  lines: string[];
}

/** Bars up for a week the book won and down for one it lost, with the amount on each. */
export function ResultBars({ columns, height = 160 }: { columns: ResultColumn[]; height?: number }) {
  const tip = useTip();
  const left = 6;
  const right = 6;
  const top = 18;
  const bottom = 24;
  const max = Math.max(1, ...columns.map((c) => Math.abs(c.value)));
  const plotH = height - top - bottom;
  const zero = top + plotH / 2;
  const slot = (W - left - right) / Math.max(columns.length, 1);
  const bw = Math.min(slot - 6, 40);
  return (
    <div ref={tip.box} className="relative" onPointerLeave={tip.hide}>
      <svg viewBox={`0 0 ${W} ${height}`} className="block w-full" role="img" aria-label="The book's result by week">
        <line x1={left} x2={W - right} y1={zero} y2={zero} stroke={MUTED} />
        {columns.map((c, i) => {
          const cx = left + slot * i + slot / 2;
          const h = (Math.abs(c.value) / max) * (plotH / 2 - 14);
          const up = c.value >= 0;
          const lines = [c.label, ...c.lines];
          return (
            <g
              key={c.label}
              tabIndex={0}
              role="img"
              aria-label={lines.join(', ')}
              onPointerMove={(e) => tip.at(e, lines)}
              onFocus={(e) => tip.focus(e.currentTarget, lines)}
              onBlur={tip.hide}
            >
              <rect x={cx - slot / 2} y={top} width={slot} height={plotH} fill="transparent" />
              <rect x={cx - bw / 2} y={up ? zero - h : zero} width={bw} height={Math.max(h, 1)} rx={3} fill={up ? GOOD : BAD} />
              <text x={cx} y={up ? zero - h - 4 : zero + h + 12} fontSize={11} fill={INK} textAnchor="middle">
                {signed(c.value)}
              </text>
              <text x={cx} y={height - 7} fontSize={11} fill={MUTED} textAnchor="middle">
                {c.label}
              </text>
            </g>
          );
        })}
      </svg>
      {tip.node}
    </div>
  );
}

export interface StepSeries {
  label: string;
  /** Oldest first. */
  points: Array<{ t: number; v: number }>;
}

/** How the price of each pick in a pool has moved. Flat between changes. */
export function StepLines({
  series,
  height = 170,
  format,
  from,
  to,
}: {
  series: StepSeries[];
  height?: number;
  format: (value: number) => string;
  from: number;
  to: number;
}) {
  const tip = useTip();
  const left = 38;
  const right = 8;
  const top = 10;
  const bottom = 22;
  const values = series.flatMap((s) => s.points.map((p) => p.v));
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const pad = (hi - lo || 1) * 0.15;
  const y0 = Math.max(1, lo - pad);
  const y1 = hi + pad;
  const plotH = height - top - bottom;
  const span = to - from || 1;
  const x = (t: number) => left + ((t - from) / span) * (W - left - right);
  const y = (v: number) => top + plotH * (1 - (v - y0) / (y1 - y0));
  const stamp = (t: number) =>
    new Date(t).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      ...(span < 86_400_000 ? { minute: '2-digit' as const } : {}),
      timeZone: 'America/New_York',
    });
  return (
    <div ref={tip.box} className="relative" onPointerLeave={tip.hide}>
      <svg viewBox={`0 0 ${W} ${height}`} className="block w-full" role="img" aria-label="Price history of each pick in this pool">
        {[0, 0.5, 1].map((f) => {
          const v = y0 + (y1 - y0) * f;
          return (
            <g key={f}>
              <line x1={left} x2={W - right} y1={y(v)} y2={y(v)} stroke={GRID} />
              <text x={left - 4} y={y(v) + 4} fontSize={11} fill={MUTED} textAnchor="end">
                {format(v)}
              </text>
            </g>
          );
        })}
        {series.map((s, k) => {
          const color = SERIES[k % SERIES.length];
          const pts = [...s.points, { t: to, v: s.points[s.points.length - 1].v }];
          const d = pts.reduce((acc, p, i) => (i === 0 ? `M${x(p.t)} ${y(p.v)}` : `${acc} H${x(p.t)} V${y(p.v)}`), '');
          return (
            <g key={s.label}>
              <path d={d} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />
              {s.points.map((p, i) => {
                const lines = [s.label, format(p.v), stamp(p.t)];
                return (
                  <circle
                    key={i}
                    cx={x(p.t)}
                    cy={y(p.v)}
                    r={4}
                    fill={color}
                    stroke={SURFACE}
                    strokeWidth={2}
                    tabIndex={0}
                    aria-label={lines.join(', ')}
                    onPointerMove={(e) => tip.at(e, lines)}
                    onFocus={(e) => tip.focus(e.currentTarget, lines)}
                    onBlur={tip.hide}
                  />
                );
              })}
            </g>
          );
        })}
        <text x={left} y={height - 6} fontSize={11} fill={MUTED}>
          {stamp(from)}
        </text>
        <text x={W - right} y={height - 6} fontSize={11} fill={MUTED} textAnchor="end">
          {stamp(to)}
        </text>
      </svg>
      {tip.node}
    </div>
  );
}
