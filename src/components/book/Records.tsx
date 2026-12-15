'use client';

import { useEffect, useRef, useState } from 'react';
import { betNet, describeBet, type Bet, type BookState, type LeaderRow } from '../../lib/book';
import type { Reply } from '../../hooks/useBook';
import { formatPrice } from '../../lib/odds';
import type { Game } from '../../lib/types';
import { Heading, Section, type TeamLookup } from '../ui';
import { bucks, ResultPill } from './parts';

type Act = (action: string, payload?: Record<string, unknown>) => Promise<Reply>;

/** Sell an open bet back at the price on offer. It asks once, and the server checks the amount again. */
function CashOut({ bet, act }: { bet: Bet; act: Act }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const quote = bet.cashout;
  if (!quote) return null;
  if (quote.offer === undefined) {
    return quote.reason ? (
      <p className="mt-1 text-xs text-muted" data-cashout-reason={bet.id}>
        {quote.reason}
      </p>
    ) : null;
  }
  const offer = quote.offer;
  const confirm = async () => {
    setBusy(true);
    const reply = await act('cashout', { betId: bet.id, offer });
    setBusy(false);
    if (reply.error) {
      setAsking(false);
      setMessage(reply.error);
    }
  };
  return (
    <div className="mt-3" data-cashout={bet.id}>
      {asking ? (
        <div className="rounded-lg bg-raised p-2 text-sm">
          <p>
            Take <b>{bucks(offer)}</b> now? You give up the {bucks(bet.returns)} this bet returns if it wins. This can’t be
            undone.
          </p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={confirm}
              data-cashout-confirm={bet.id}
              className="min-h-10 rounded-full bg-accent px-4 text-sm font-bold text-page disabled:opacity-50"
            >
              {busy ? 'Cashing out…' : `Cash out ${bucks(offer)}`}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setAsking(false)}
              className="min-h-10 rounded-full px-4 text-sm font-semibold text-muted"
            >
              Keep it
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => {
            setMessage(null);
            setAsking(true);
          }}
          data-cashout-open={bet.id}
          className="min-h-11 w-full rounded-full bg-accent px-4 text-base font-extrabold text-page"
        >
          Cash out {bucks(offer)}
        </button>
      )}
      {message && (
        <p role="alert" className="mt-1 text-xs text-bad" data-cashout-error={bet.id}>
          {message}
        </p>
      )}
    </div>
  );
}

function Slip({
  bet,
  games,
  teams,
  who,
  act,
}: {
  bet: Bet;
  games: readonly Game[];
  teams: TeamLookup;
  who?: string;
  act?: Act;
}) {
  const { title, detail } = describeBet(bet, bet.week, games, (id) => teams[id].name);
  const outcome =
    bet.result === 'open'
      ? `returns ${bucks(bet.returns)}`
      : bet.result === 'won'
        ? `paid ${bucks(bet.paid)}`
        : bet.result === 'void'
          ? 'stake returned'
          : bet.result === 'cashed'
            ? `cashed out for ${bucks(bet.paid)}`
            : `lost ${bucks(bet.stake)}`;
  const won = bet.result === 'won';
  const profit = Math.round(betNet(bet) * 100) / 100;
  const open = bet.result === 'open';
  return (
    <li
      className={`rounded-xl p-3 ${won ? 'border-l-4 border-in bg-in-soft' : 'bg-card'}`}
      data-bet={bet.id}
      data-won={won ? '' : undefined}
    >
      {who && (
        <p className="text-xs font-bold text-accent" data-bettor>
          Bet by {who}
        </p>
      )}
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 text-base font-bold leading-snug">{title}</p>
        <ResultPill result={bet.result} />
      </div>
      <p className="text-sm text-muted">{detail}</p>
      {bet.legs && (
        <ul className="mt-1 space-y-0.5 border-l-2 border-line pl-2">
          {bet.legs.map((leg) => {
            const text = describeBet(leg, bet.week, games, (id) => teams[id].name);
            return (
              <li key={leg.gameId} className="text-sm">
                <span className="font-semibold">{text.title}</span>{' '}
                <span className="tabular-nums text-muted">{formatPrice(leg.price)}</span>
                {leg.result !== 'open' && (
                  <span className={leg.result === 'won' ? 'text-in' : leg.result === 'lost' ? 'text-bad' : 'text-muted'}>
                    {' '}
                    {leg.result === 'void' ? 'refunded' : leg.result}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <div className="mt-2 flex items-end justify-between gap-3 tabular-nums" data-stakes>
        <p>
          <span className="block text-xs text-muted">{bet.free ? 'Free bet' : who ? 'Staked' : 'You bet'}</span>
          <span className="text-xl font-extrabold leading-none" data-stake>
            {bucks(bet.stake)}
          </span>{' '}
          <span className="text-sm font-semibold text-muted">at {formatPrice(bet.price)}</span>
        </p>
        <p className="text-right">
          <span className="block text-xs text-muted">
            {open ? (bet.free ? 'Wins' : who ? 'Would return' : 'Returns if it wins') : won ? 'Paid' : bet.result === 'void' ? 'Refunded' : bet.result === 'cashed' ? 'Cashed out' : 'Net'}
          </span>
          <span
            className={`text-xl font-extrabold leading-none ${won ? 'text-in' : bet.result === 'lost' ? 'text-bad' : ''}`}
            data-profit={won && profit > 0 ? '' : undefined}
          >
            {open
              ? bucks(bet.free ? bet.returns - bet.stake : bet.returns)
              : won
                ? `+${bucks(profit)}`
                : bet.result === 'lost'
                  ? bet.free
                    ? bucks(0)
                    : `−${bucks(bet.stake)}`
                  : bucks(bet.paid)}
          </span>
        </p>
      </div>
      {!open && <p className="sr-only">{outcome}</p>}
      {act && open && <CashOut bet={bet} act={act} />}
    </li>
  );
}

const SEEN_WINS = 'wonk-wins-seen';
const readSeen = (): string[] => {
  try {
    return JSON.parse(window.localStorage.getItem(SEEN_WINS) ?? '[]') as string[];
  } catch {
    return [];
  }
};

const CONFETTI = ['var(--color-in)', 'var(--color-accent)', 'var(--color-bye)', 'var(--color-in)', 'var(--color-accent)'];

/** A one-time pop for bets that have won since you last looked. */
function WinBanner({ wins, onOpen }: { wins: readonly Bet[]; onOpen: () => void }) {
  const [fresh, setFresh] = useState<readonly Bet[]>([]);
  useEffect(() => {
    const seen = new Set(readSeen());
    setFresh(wins.filter((b) => !seen.has(String(b.id))));
  }, [wins]);
  if (!fresh.length) return null;
  const profit = fresh.reduce((sum, b) => sum + betNet(b), 0);
  const dismiss = () => {
    try {
      window.localStorage.setItem(SEEN_WINS, JSON.stringify([...new Set([...readSeen(), ...wins.map((b) => String(b.id))])]));
    } catch {
      /* private mode: the banner just comes back next time */
    }
    setFresh([]);
  };
  return (
    <div className="relative overflow-hidden rounded-2xl border border-in bg-in-soft p-4" data-win-banner role="status">
      <div className="confetti pointer-events-none absolute inset-0" aria-hidden="true">
        {Array.from({ length: 26 }, (_, i) => (
          <span
            key={i}
            style={{
              left: `${(i * 37) % 100}%`,
              background: CONFETTI[i % CONFETTI.length],
              animationDelay: `${(i % 7) * 90}ms`,
            }}
          />
        ))}
      </div>
      <button type="button" data-win-open onClick={onOpen} className="relative block w-full min-h-11 text-left">
        <span className="block text-sm font-bold text-in">
          {fresh.length === 1 ? 'You cashed a ticket' : `${fresh.length} tickets came in`}
        </span>
        <span className="block text-3xl font-extrabold tabular-nums text-in" data-win-total>
          +{bucks(Math.round(profit * 100) / 100)}
        </span>
        <span className="block text-xs font-semibold text-in underline">See your wins</span>
      </button>
      <button
        type="button"
        data-win-dismiss
        onClick={dismiss}
        className="mt-2 min-h-10 rounded-full bg-in px-5 text-sm font-bold text-page"
      >
        Nice
      </button>
    </div>
  );
}

export function MyBets({
  state,
  games,
  teams,
  act,
}: {
  state: BookState;
  games: readonly Game[];
  teams: TeamLookup;
  act: Act;
}) {
  const me = state.me;
  const [filter, setFilter] = useState<'all' | 'open' | 'won' | 'lost'>('all');
  const list = useRef<HTMLDivElement>(null);
  if (!me) return <p className="text-sm">Sign in above to see your bets.</p>;
  const open = me.bets.filter((b) => b.result === 'open');
  const settled = me.bets.filter((b) => b.result !== 'open');
  const atRisk = open.reduce((sum, b) => sum + b.stake, 0);
  const net = settled.reduce((sum, b) => sum + betNet(b), 0);
  const wins = settled.filter((b) => b.result === 'won');
  const losses = settled.filter((b) => b.result === 'lost');
  const best = wins.reduce((top, b) => Math.max(top, betNet(b)), 0);
  const shown = filter === 'open' ? [] : filter === 'won' ? wins : filter === 'lost' ? losses : settled;
  return (
    <div className="space-y-6">
      <WinBanner
        wins={wins}
        onOpen={() => {
          setFilter('won');
          window.setTimeout(() => list.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
        }}
      />
      <dl className="grid grid-cols-2 gap-3">
        <div className="rounded-xl bg-card p-3">
          <dt className="text-xs text-muted">Riding on open bets</dt>
          <dd className="text-xl font-extrabold tabular-nums">{bucks(atRisk)}</dd>
        </div>
        <div className="rounded-xl bg-card p-3">
          <dt className="text-xs text-muted">Won or lost so far</dt>
          <dd className={`text-xl font-extrabold tabular-nums ${net > 0 ? 'text-in' : net < 0 ? 'text-bad' : ''}`}>
            {net > 0 ? '+' : net < 0 ? '−' : ''}
            {bucks(Math.abs(Math.round(net * 100) / 100))}
          </dd>
        </div>
        {(wins.length > 0 || losses.length > 0) && (
          <>
            <div className="rounded-xl bg-card p-3" data-record>
              <dt className="text-xs text-muted">Record</dt>
              <dd className="text-xl font-extrabold tabular-nums">
                {wins.length}–{losses.length}
              </dd>
            </div>
            <div className="rounded-xl bg-card p-3" data-best-hit>
              <dt className="text-xs text-muted">Best hit</dt>
              <dd className={`text-xl font-extrabold tabular-nums ${best > 0 ? 'text-in' : ''}`}>
                {best > 0 ? `+${bucks(Math.round(best * 100) / 100)}` : '–'}
              </dd>
            </div>
          </>
        )}
      </dl>
      {me.bets.length > 0 && (
        <div role="group" aria-label="Filter bets" className="flex flex-wrap gap-2" data-bet-filter>
          {(
            [
              ['all', 'All', me.bets.length],
              ['open', 'Open', open.length],
              ['won', 'Won', wins.length],
              ['lost', 'Lost', losses.length],
            ] as const
          ).map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
              data-filter={id}
              className={`min-h-10 rounded-full px-4 text-sm font-semibold ${
                filter === id ? 'bg-accent text-page' : 'bg-raised text-ink'
              }`}
            >
              {label} <span className="tabular-nums opacity-70">{count}</span>
            </button>
          ))}
        </div>
      )}
      {(filter === 'all' || filter === 'open') && (
      <Section>
        <Heading title="Open bets" />
        {open.length ? (
          <ul className="space-y-2">
            {open.map((b) => (
              <Slip key={b.id} bet={b} games={games} teams={teams} act={act} />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">No open bets. Tap any price to make one.</p>
        )}
      </Section>
      )}
      {shown.length > 0 && (
        <Section>
          <div ref={list} className="scroll-mt-16" />
          <Heading title={filter === 'won' ? 'Won' : filter === 'lost' ? 'Lost' : 'Settled'} />
          <ul className="space-y-2">
            {shown.map((b) => (
              <Slip key={b.id} bet={b} games={games} teams={teams} />
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}

export function Leaders({ state, games, teams }: { state: BookState; games: readonly Game[]; teams: TeamLookup }) {
  const { bankroll, commissioner } = state.settings;
  // Only teams with at least one bet can win the prize, so they rank first. The commissioner's results show
  // in the list but take no place in the ranking.
  const placed = (r: LeaderRow) => r.placed ?? r.won + r.lost + r.open;
  const rows = [...state.leaderboard].sort((a, b) => Number(placed(b) > 0) - Number(placed(a) > 0) || b.total - a.total);
  const eligible = rows.filter((r) => placed(r) > 0 && r.teamId !== commissioner);
  // Everyone who hasn't bet ties for last, just below the last team that can win.
  const lastPlace = eligible.length + 1;
  const weeks = [...new Set(state.revealed.map((b) => b.week))].sort((a, b) => b - a);
  return (
    <div className="space-y-6">
      <Section>
        <Heading
          title="Leaderboard"
          hint="Wonk Book prize: most Wonk Bucks after Week 17 picks their Week 1 opponent in 2027. Place at least one bet to qualify. Open bets count at what was staked."
        />
        <ol>
          {rows.map((r) => {
            const qualifies = placed(r) > 0;
            const isCommissioner = r.teamId === commissioner;
            const rank = qualifies && !isCommissioner ? 1 + eligible.filter((o) => o.total > r.total).length : null;
            const joined = state.claimed.includes(r.teamId);
            const record = `${r.won} won, ${r.lost} lost${r.cashed ? `, ${r.cashed} cashed out` : ''}${r.open ? `, ${r.open} open` : ''}`;
            const label = qualifies ? (isCommissioner ? '–' : String(rank)) : `T${lastPlace}`;
            return (
              <li
                key={r.teamId}
                data-leader={r.teamId}
                className={`grid grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-2 border-t border-line py-2 ${
                  state.me?.teamId === r.teamId ? 'bg-accent-soft' : ''
                } ${qualifies ? '' : 'opacity-50'}`}
              >
                <span className="pl-1 text-sm font-bold tabular-nums">{label}</span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-bold">{teams[r.teamId].name}</span>
                  <span className="block text-xs text-muted">
                    {r.won + r.lost + r.open + (r.cashed ?? 0) ? record : joined ? 'No bets yet' : 'Not signed up'}{!qualifies && joined ? ' · bet to qualify' : ''}{isCommissioner ? ' · commissioner' : ''}
                  </span>
                </span>
                <span
                  className={`pr-1 text-sm font-extrabold tabular-nums ${
                    r.total > bankroll ? 'text-in' : r.total < bankroll ? 'text-bad' : ''
                  }`}
                >
                  {bucks(r.total)}
                </span>
              </li>
            );
          })}
        </ol>
      </Section>
      <Section>
        <Heading title="Everyone’s bets" hint="A week’s bets show up here once its betting closes." />
        {!weeks.length && <p className="text-sm text-muted">Nothing to show yet.</p>}
        {weeks.map((week) => (
          <details key={week} open={week === weeks[0]}>
            <summary className="min-h-10 py-2 text-sm font-bold">Week {week}</summary>
            <ul>
              {state.revealed
                .filter((b) => b.week === week)
                .map((b) => (
                  <Slip key={b.id} bet={b} games={games} teams={teams} who={teams[b.teamId].name} />
                ))}
            </ul>
          </details>
        ))}
      </Section>
    </div>
  );
}
