'use client';

import { useCallback, useEffect, useState } from 'react';
import type { BookState, OddsLogRow } from '../../lib/book';
import { priceCsv, priceRows, quoteText, type PriceRow, type PriceSection } from '../../lib/prices';
import type { Game } from '../../lib/types';
import { Segmented, type TeamLookup } from '../ui';
import type { Act } from './Account';
import { easternTime } from './parts';

const SECTIONS: Array<{ id: PriceSection; title: string }> = [
  { id: 'games', title: 'Game lines' },
  { id: 'props', title: 'Weekly props' },
  { id: 'futures', title: 'Futures' },
];

/** Every selection on the board, where it opened and where it is now (or closed). One row per balanced line. */
export function Prices({
  state,
  teams,
  games,
  act,
}: {
  state: BookState;
  teams: TeamLookup;
  games: readonly Game[];
  act: Act;
}) {
  const [log, setLog] = useState<OddsLogRow[] | null>(null);
  const [error, setError] = useState('');
  const [show, setShow] = useState<'all' | 'moved'>('all');

  const load = useCallback(async () => {
    const reply = await act('oddslog');
    if (reply.error) setError(reply.error);
    else {
      setError('');
      setLog(reply.log ?? []);
    }
  }, [act]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const board = state.board;
  if (!board) return null;
  if (error) return <p className="text-sm font-semibold text-bad">{error}</p>;
  if (!log) return <p className="text-sm text-muted">Loading…</p>;

  const name = (id: string) => teams[id]?.name ?? id;
  const rows = priceRows(board.lines, log, games, board.week, name);
  const movedCount = rows.filter((r) => r.moved).length;
  const closed = !board.open;
  const shown = show === 'moved' ? rows.filter((r) => r.moved) : rows;

  const download = () => {
    const url = URL.createObjectURL(new Blob([priceCsv(rows, board.week)], { type: 'text/csv' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `wonk-prices-week-${board.week}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="space-y-3" data-prices aria-label="Prices">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold">{closed ? 'Open and close' : 'Open and now'}</h3>
        <button type="button" onClick={download} className="min-h-10 rounded-full border border-line px-4 text-sm font-bold">
          Download CSV
        </button>
      </div>
      <Segmented
        label="Prices shown"
        value={show}
        onChange={setShow}
        compact
        options={[
          { value: 'all', label: `All ${rows.length}` },
          { value: 'moved', label: `Moved ${movedCount}` },
        ]}
      />
      {!shown.length && <p className="text-sm text-muted">Nothing has moved since the lines went up.</p>}
      {SECTIONS.map((section) => {
        const list = shown.filter((r) => r.section === section.id);
        if (!list.length) return null;
        return (
          <details key={section.id} open={show === 'moved' || section.id === 'games'} data-prices-section={section.id}>
            <summary className="min-h-10 cursor-pointer py-2 text-sm font-semibold text-muted">
              {section.title} · {list.length}
            </summary>
            <ul>
              {list.map((r) => (
                <PriceItem key={r.id} row={r} />
              ))}
            </ul>
          </details>
        );
      })}
    </section>
  );
}

function PriceItem({ row }: { row: PriceRow }) {
  return (
    <li className="border-t border-line py-2" data-price-row>
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 text-sm">
          <span className="block font-bold leading-tight">{row.title}</span>
          <span className="block text-xs text-muted">{row.detail}</span>
        </p>
        {row.moves > 0 && row.lastAt && (
          <p className="shrink-0 text-right text-xs text-muted">
            {row.moves === 1 ? '1 move' : `${row.moves} moves`}
            <span className="block">{easternTime(row.lastAt)}</span>
          </p>
        )}
      </div>
      <ul className="mt-1 space-y-0.5">
        {row.sides.map((s) => (
          <li key={s.key} className="flex items-baseline justify-between gap-3 text-sm tabular-nums" data-price-side>
            <span className="min-w-0 truncate">{s.label}</span>
            <span className="shrink-0">
              {s.moved ? (
                <>
                  <span className="text-muted">{quoteText(row.market, s.open)} →</span>{' '}
                  <b>{quoteText(row.market, s.now)}</b>
                </>
              ) : (
                <span>{quoteText(row.market, s.now)}</span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </li>
  );
}
