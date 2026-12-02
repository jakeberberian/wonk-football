'use client';

import type { BetResult, BoardLine } from '../../lib/book';
import { formatLine, formatPrice } from '../../lib/odds';

/** Play money, with cents only when there are some. */
export const bucks = (value: number): string =>
  `${value < 0 ? '−' : ''}$${Math.abs(value).toLocaleString('en-US', {
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;

export const easternTime = (iso: string): string =>
  `${new Date(iso).toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'America/New_York',
  })} ET`;

/** What the buttons need to know about the board they're on. */
export interface Counter {
  /** False when nothing can be bet: closed, or just a preview. */
  open: boolean;
  selected: (key: string) => boolean;
  blocked: (line: BoardLine) => string | null;
  pick: (line: BoardLine) => void;
}

/** The small text above a price: the point spread or the total. */
export function lineLabel(line: BoardLine): string | undefined {
  if (line.market === 'spread') return formatLine(line.line ?? 0);
  if (line.market === 'total') return `${line.pick === 'over' ? 'O' : 'U'} ${line.line}`;
  return undefined;
}

export function PriceButton({
  line,
  counter,
  label = line ? lineLabel(line) : undefined,
  describe,
}: {
  line: BoardLine | undefined;
  counter: Counter;
  label?: string;
  /** Read out by screen readers, since a bare price says little. */
  describe: string;
}) {
  if (!line) {
    return (
      <span className="flex min-h-12 items-center justify-center rounded-lg border border-line px-1 text-xs text-muted">
        Off
      </span>
    );
  }
  if (line.suspended) {
    return (
      <span
        data-down={line.key}
        title={line.why}
        className="flex min-h-12 flex-col items-center justify-center rounded-lg border border-dashed border-line px-1 text-xs leading-tight text-muted"
      >
        <span>Down</span>
        <span className="text-[10px]">{formatPrice(line.price)}</span>
      </span>
    );
  }
  const selected = counter.selected(line.key);
  const blocked = counter.open && counter.blocked(line) !== null;
  const lineMoved = line.openLine !== undefined && line.openLine !== line.line;
  const moved = lineMoved || (line.open !== undefined && line.open !== line.price);
  const was = lineMoved
    ? line.market === 'total'
      ? String(line.openLine)
      : formatLine(line.openLine as number)
    : formatPrice(line.open as number);
  const tone = !counter.open
    ? 'bg-card text-muted'
    : blocked
      ? 'border border-dashed border-line text-muted'
      : selected
        ? 'bg-accent text-page'
        : 'bg-raised text-accent hover:ring-1 hover:ring-accent';
  return (
    <button
      type="button"
      data-price={line.key}
      aria-pressed={selected}
      aria-label={`${describe} ${label ?? ''} ${formatPrice(line.price)}${moved ? `, moved from ${was}` : ''}${blocked ? ', not allowed for you' : ''}`}
      disabled={!counter.open}
      onClick={() => counter.pick(line)}
      className={`flex min-h-12 w-full flex-col items-center justify-center rounded-lg px-1 leading-tight ${tone}`}
    >
      {label && <span className={`text-xs ${selected ? 'font-semibold' : 'text-muted'}`}>{label}</span>}
      <span className="text-sm font-bold tabular-nums">{formatPrice(line.price)}</span>
      {moved && (
        <span data-moved={line.key} className={`text-[10px] tabular-nums ${selected ? '' : 'text-muted'}`}>
          was {was}
        </span>
      )}
    </button>
  );
}

const RESULTS: Record<BetResult, [string, string]> = {
  open: ['Open', 'bg-bye-soft text-bye'],
  won: ['Won', 'bg-in-soft text-in'],
  lost: ['Lost', 'bg-bad-soft text-bad'],
  void: ['Refunded', 'bg-raised text-muted'],
  cashed: ['Cashed out', 'bg-raised text-muted'],
};

export function ResultPill({ result }: { result: BetResult }) {
  const [label, tone] = RESULTS[result];
  return <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ${tone}`}>{label}</span>;
}
