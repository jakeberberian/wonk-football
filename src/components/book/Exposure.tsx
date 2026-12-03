'use client';

import { useCallback, useEffect, useState } from 'react';
import { describeBet, MARKET_TITLES, type BookState, type ExposureParlays, type ExposurePick } from '../../lib/book';
import { buildPools, parlayLegs, riskLimits, type Pool, type PoolPick } from '../../lib/bookmaker';
import type { Game } from '../../lib/types';
import type { TeamLookup } from '../ui';
import type { Act } from './Account';
import { bucks } from './parts';

export type ExposureKind = 'flags' | 'market' | 'pick' | 'rooting';

interface Loaded {
  picks: ExposurePick[];
  parlays: ExposureParlays;
}

/** Open money, loaded and refreshed every 30 seconds. */
function useExposure(act: Act): { data: Loaded | null; error: string } {
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const reply = await act('exposure');
    if (reply.error) setError(reply.error);
    else {
      setError('');
      setData({ picks: reply.lines ?? [], parlays: reply.parlays ?? { bets: 0, stake: 0, returns: 0, who: [] } });
    }
  }, [act]);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(timer);
  }, [load]);
  return { data, error };
}

const signed = (n: number): string => `${n < 0 ? '−' : n > 0 ? '+' : ''}${bucks(Math.abs(n))}`;

function Row({
  title,
  detail,
  value,
  note,
  tone,
  tag,
}: {
  title: string;
  detail?: string;
  value: string;
  note?: string;
  tone?: 'bad' | 'in';
  tag?: { text: string; bad: boolean };
}) {
  return (
    <li className="border-t border-line py-2">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 text-sm">
          <span className="block font-bold leading-tight">
            {title}
            {tag && (
              <span
                className={`ml-2 rounded-full px-2 py-0.5 align-middle text-xs font-bold ${tag.bad ? 'bg-bad-soft text-bad' : 'bg-bye-soft text-bye'}`}
                data-flag
              >
                {tag.text}
              </span>
            )}
          </span>
          {detail && <span className="block text-xs text-muted">{detail}</span>}
        </p>
        <p className="shrink-0 text-right text-sm tabular-nums">
          <span className={`block font-bold ${tone === 'bad' ? 'text-bad' : tone === 'in' ? 'text-in' : ''}`}>{value}</span>
          {note && <span className="block text-xs text-muted">{note}</span>}
        </p>
      </div>
    </li>
  );
}

/** One of the open-money views: what is flagged, and the money by market, by pick, and by outcome. */
export function ExposureView({
  kind,
  state,
  teams,
  games,
  act,
}: {
  kind: ExposureKind;
  state: BookState;
  teams: TeamLookup;
  games: readonly Game[];
  act: Act;
}) {
  const { data, error } = useExposure(act);
  const [all, setAll] = useState(false);
  if (error) return <p className="text-sm font-semibold text-bad">{error}</p>;
  if (!data) return <p className="text-sm text-muted">Loading…</p>;
  if (!data.picks.length && !data.parlays.bets) return <p className="text-sm text-muted" data-exposure-empty>No open bets.</p>;

  const limits = riskLimits(state.settings);
  const pools = buildPools(data.picks, limits);
  const name = (id: string) => teams[id]?.name ?? id;
  const describe = (p: PoolPick, week: number) => describeBet(p, week, games, name);
  const parlayWorst = Math.max(0, data.parlays.returns - data.parlays.stake);
  const parlayUsed = limits.maxParlayLiability > 0 ? parlayWorst / limits.maxParlayLiability : 0;
  const week = state.board?.week ?? 0;

  if (kind === 'flags') {
    const flagged = pools.filter((p) => p.status !== 'ok');
    const parlayFlag = parlayUsed >= limits.shortenFrom;
    const down = (state.board?.lines ?? []).filter((l) => l.suspended).length;
    const rows = flagged.map((p: Pool) => {
      const worst = p.picks[0];
      const text = describe(worst, p.week);
      return (
        <Row
          key={p.key}
          title={text.title}
          detail={text.detail}
          value={signed(-p.liability)}
          note={`${Math.round(p.used * 100)}% of limit`}
          tone="bad"
          tag={{ text: p.status === 'danger' ? 'At limit' : 'Near limit', bad: p.status === 'danger' }}
        />
      );
    });
    return (
      <div data-risk-flags>
        <h3 className="text-sm font-bold">Flagged</h3>
        {!rows.length && !parlayFlag ? (
          <p className="text-sm text-muted" data-no-flags>
            Nothing flagged. Every line is under {Math.round(limits.shortenFrom * 100)}% of its limit.
          </p>
        ) : (
          <ul>
            {rows}
            {parlayFlag && (
              <Row
                title="Parlays"
                detail="If they all hit"
                value={signed(-parlayWorst)}
                note={`${Math.round(parlayUsed * 100)}% of limit`}
                tone="bad"
                tag={{ text: parlayUsed >= limits.dangerAt ? 'At limit' : 'Near limit', bad: parlayUsed >= limits.dangerAt }}
              />
            )}
          </ul>
        )}
        {down > 0 && (
          <p className="mt-1 text-xs text-muted" data-lines-down>
            {down} {down === 1 ? 'line is' : 'lines are'} down right now.
          </p>
        )}
      </div>
    );
  }

  if (kind === 'market') {
    const markets = new Map<string, { title: string; bets: number; handle: number; worst: number }>();
    for (const pool of pools) {
      const row = markets.get(pool.market) ?? { title: MARKET_TITLES[pool.market], bets: 0, handle: 0, worst: 0 };
      row.bets += pool.picks.reduce((sum, p) => sum + p.bets, 0);
      row.handle += pool.handle;
      row.worst += pool.liability;
      markets.set(pool.market, row);
    }
    if (data.parlays.bets) {
      markets.set('parlay', { title: 'Parlays', bets: data.parlays.bets, handle: data.parlays.stake, worst: parlayWorst });
    }
    const rows = [...markets.values()].sort((a, b) => b.worst - a.worst || b.handle - a.handle);
    return (
      <div data-by-market>
        <ul>
          {rows.map((r) => (
            <Row
              key={r.title}
              title={r.title}
              detail={`${r.bets} ${r.bets === 1 ? 'bet' : 'bets'}`}
              value={r.worst > 0 ? signed(-r.worst) : '$0'}
              note={`${bucks(r.handle)} in`}
              tone={r.worst > 0 ? 'bad' : undefined}
            />
          ))}
        </ul>
        <p className="mt-1 text-xs text-muted">Worst case per market if every pool goes against you.</p>
      </div>
    );
  }

  // Every pick the book has taken, with what the book makes or loses if it wins.
  const picks = pools.flatMap((pool) => pool.picks.map((p) => ({ pool, p })));
  if (kind === 'pick') {
    const rows = [...picks].sort((a, b) => a.p.net - b.p.net || b.p.stake - a.p.stake);
    const shown = all ? rows : rows.slice(0, 12);
    return (
      <div data-by-pick>
        <ul>
          {shown.map(({ pool, p }) => {
            const text = describe(p, pool.week);
            return (
              <Row
                key={`${pool.key}|${p.pick}|${p.line ?? ''}`}
                title={text.title}
                detail={text.detail}
                value={signed(p.net)}
                note={`${bucks(p.stake)} on it`}
                tone={p.net < 0 ? 'bad' : p.net > 0 ? 'in' : undefined}
              />
            );
          })}
        </ul>
        {rows.length > 12 && (
          <button type="button" onClick={() => setAll(!all)} className="min-h-10 text-sm font-semibold text-accent">
            {all ? 'Show fewer' : `Show all ${rows.length}`}
          </button>
        )}
        <p className="mt-1 text-xs text-muted">What you make or lose if that pick wins.</p>
      </div>
    );
  }

  const against = picks.filter(({ p }) => p.net < 0).sort((a, b) => a.p.net - b.p.net).slice(0, 8);
  const forYou = picks.filter(({ p }) => p.net > 0).sort((a, b) => b.p.net - a.p.net).slice(0, 8);
  const legs = parlayLegs(data.parlays).slice(0, 5);
  const list = (rows: typeof picks) => (
    <ul>
      {rows.map(({ pool, p }) => {
        const text = describe(p, pool.week);
        return (
          <Row
            key={`${pool.key}|${p.pick}|${p.line ?? ''}`}
            title={text.title}
            detail={text.detail}
            value={signed(p.net)}
            tone={p.net < 0 ? 'bad' : 'in'}
          />
        );
      })}
    </ul>
  );
  return (
    <div className="space-y-4" data-rooting>
      <section>
        <h3 className="text-sm font-bold">Root against</h3>
        {against.length ? list(against) : <p className="text-sm text-muted">Nothing costs you money.</p>}
      </section>
      <section>
        <h3 className="text-sm font-bold">Root for</h3>
        {forYou.length ? list(forYou) : <p className="text-sm text-muted">Nothing is leaning your way yet.</p>}
      </section>
      {legs.length > 0 && (
        <section>
          <h3 className="text-sm font-bold">Parlay legs to miss</h3>
          <ul>
            {legs.map((leg) => {
              const text = describeBet({ market: leg.market, gameId: leg.gameId, pick: leg.pick, line: leg.line }, week, games, name);
              return (
                <Row
                  key={leg.key}
                  title={text.title}
                  detail={text.detail}
                  value={`${leg.parlays} ${leg.parlays === 1 ? 'parlay' : 'parlays'}`}
                  note={`${bucks(leg.stake)} in`}
                />
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
