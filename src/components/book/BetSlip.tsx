'use client';

import { useState } from 'react';
import { alreadyStaked, boostCap, describeBet, stakeCap, usedBoost, winReturn, type BoardLine, type BookState } from '../../lib/book';
import { formatLine, formatPrice } from '../../lib/odds';
import type { Game, TeamInfo } from '../../lib/types';
import type { TeamLookup } from '../ui';
import { SignIn, type Act } from './Account';
import { bucks } from './parts';

const QUICK = [25, 50, 100];

/** One bet at a time: choose a stake, see the return, place it. */
export function BetSlip({
  line,
  seenPrice,
  seenLine,
  guest = false,
  onSignIn,
  week,
  games,
  teams,
  teamList,
  state,
  blocked,
  act,
  onClose,
  onPlaced,
}: {
  line: BoardLine;
  /** The price when it was tapped, to flag a change. */
  seenPrice: number;
  seenLine: number | null;
  /** Someone outside the league: everything works but placing the bet. */
  guest?: boolean;
  onSignIn?: () => void;
  week: number;
  games: readonly Game[];
  teams: TeamLookup;
  teamList: readonly TeamInfo[];
  state: BookState;
  blocked: string | null;
  act: Act;
  onClose: () => void;
  onPlaced: () => void;
}) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [useBoost, setUseBoost] = useState(false);
  const me = state.me;
  const { title, detail } = describeBet(line, week, games, (id) => teams[id].name);
  const cap = stakeCap(line.market, state.settings);
  // The weekly boost token: a better price on one bet a week, up to a small stake.
  const boostable = line.boostPrice !== undefined && !line.suspended && state.settings.boost?.enabled === true;
  const spent = me ? usedBoost(me.bets, week) : false;
  const boosted = boostable && !spent && useBoost;
  const perBet = boosted ? boostCap(line, state.settings) : cap;
  const price = boosted ? (line.boostPrice ?? line.price) : line.price;
  const room = me ? Math.max(0, cap - alreadyStaked(me.bets, line, week)) : cap;
  // The book can also run out of room on a line, whatever the bettor's own limit is.
  const most = me
    ? Math.floor(Math.min(room, perBet, me.available, line.room ?? Infinity))
    : Math.min(perBet, line.room ?? perBet);
  const stake = Number(text);
  const valid = Number.isInteger(stake) && stake >= 1 && stake <= most;

  const place = async (event: { preventDefault: () => void }) => {
    event.preventDefault();
    if (guest) {
      onSignIn?.();
      return;
    }
    if (!valid || busy || !state.board) return;
    setBusy(true);
    setError('');
    const reply = await act('bet', { boardId: state.board.id, key: line.key, stake, price: line.price, line: line.line, ...(boosted ? { boost: true, boostPrice: line.boostPrice } : {}) });
    setBusy(false);
    if (reply.error) setError(reply.error);
    else onPlaced();
  };

  return (
    <div
      role="dialog"
      aria-label="Bet slip"
      className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-40 max-h-[72dvh] overflow-y-auto border-t-2 border-accent bg-card p-4 shadow-2xl shadow-black/70 lg:inset-x-auto lg:bottom-4 lg:right-4 lg:w-96 lg:rounded-xl lg:border-2"
    >
      <div className="mx-auto max-w-md">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="font-bold leading-tight">{title}</p>
            <p className="text-xs text-muted">{detail}</p>
          </div>
          <span className="text-lg font-extrabold tabular-nums text-accent">{formatPrice(price)}</span>
          <button type="button" aria-label="Close bet slip" onClick={onClose} className="-m-2 min-h-10 min-w-10">
            ✕
          </button>
        </div>
        {(line.price !== seenPrice || line.line !== seenLine) && (
          <p role="status" className="mt-2 text-sm font-semibold text-bye">
            {line.line !== seenLine
              ? `The number moved from ${seenLine === null ? '' : formatLine(seenLine)} to ${formatLine(line.line ?? 0)}.`
              : `The price changed from ${formatPrice(seenPrice)}.`}
          </p>
        )}

        {line.suspended ? (
          <p className="mt-3 text-sm font-semibold text-bad" data-slip-down>
            {line.why ?? 'This line is down right now.'}
          </p>
        ) : blocked ? (
          <p className="mt-3 text-sm font-semibold text-bad">{blocked}</p>
        ) : !me && !guest ? (
          <div className="mt-3 border-t border-line pt-3">
            <SignIn teams={teamList} claimed={state.claimed} act={act} />
          </div>
        ) : most < 1 ? (
          <p className="mt-3 text-sm font-semibold text-bad" data-slip-full>
            {room < 1
              ? `You’re at the $${cap} limit on this one.`
              : me && me.available < 1
                ? 'You’re out of Wonk Bucks to bet right now.'
                : 'This line is full. It comes back if bets come off.'}
          </p>
        ) : (
          <form onSubmit={place} className="mt-3 space-y-3">
            <div className="flex items-center gap-2">
              <label className="flex min-h-11 w-28 shrink-0 items-center rounded-lg border border-faint/50 bg-page px-3">
                <span className="text-muted">$</span>
                <span className="sr-only">Stake</span>
                <input
                  inputMode="numeric"
                  value={text}
                  onChange={(e) => {
                    setText(e.target.value.replace(/\D/g, '').slice(0, 4));
                    setError('');
                  }}
                  placeholder="0"
                  className="w-full bg-transparent pl-1 text-base font-bold outline-none"
                />
              </label>
              <div className="flex flex-1 gap-1">
                {QUICK.map((q) => (
                  <button
                    key={q}
                    type="button"
                    aria-label={`Add $${q}`}
                    disabled={stake >= most}
                    onClick={() => setText(String(Math.min(most, (Number.isFinite(stake) ? stake : 0) + q)))}
                    className="min-h-11 flex-1 rounded-lg bg-raised text-sm font-semibold disabled:opacity-40"
                  >
                    {q}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setText(String(most))}
                  className="min-h-11 flex-1 rounded-lg bg-raised text-sm font-semibold"
                >
                  Max
                </button>
              </div>
            </div>
            {boostable && (
              <div data-boost-toggle className="rounded-lg border border-accent/50 px-3 py-2 text-sm">
                {spent ? (
                  <p className="text-muted">You’ve used this week’s boost.</p>
                ) : (
                  <label className="flex min-h-10 cursor-pointer items-center gap-3">
                    <input
                      type="checkbox"
                      checked={useBoost}
                      onChange={(e) => {
                        setUseBoost(e.target.checked);
                        setError('');
                        const top = e.target.checked ? boostCap(line, state.settings) : cap;
                        if (stake > top) setText(String(top));
                      }}
                      className="h-5 w-5 accent-accent"
                    />
                    <span className="min-w-0 flex-1">
                      <strong className="text-accent">Use my boost: +{line.boostPct ?? 25}% on the win</strong>
                      <span className="block text-xs text-muted">
                        Pays {formatPrice(line.boostPrice ?? line.price)} instead of {formatPrice(line.price)}. One a week, up to $
                        {boostCap(line, state.settings)}. No sell-back.
                      </span>
                    </span>
                  </label>
                )}
              </div>
            )}
            <p className="text-xs text-muted">
              ${boosted ? perBet : cap} limit {boosted ? 'with the boost' : 'here'}. You can put up to ${most}{boosted ? '' : ' more'} on it
              {line.room !== undefined && line.room <= most ? ', the most the book will take on this line right now' : ''}.
            </p>
            {text !== '' && !valid && <p className="text-sm font-semibold text-bad">Enter $1 to ${most}.</p>}
            {valid && (
              <p className="flex justify-between text-sm">
                <span className="text-muted">
                  To win <strong className="text-in">{bucks(winReturn(stake, price) - stake)}</strong>
                </span>
                <span className="text-muted">
                  Returns <strong className="text-ink">{bucks(winReturn(stake, price))}</strong>
                </span>
              </p>
            )}
            {error && (
              <p role="alert" className="text-sm font-semibold text-bad">
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={!guest && (!valid || busy)}
              className="min-h-11 w-full rounded-lg bg-accent text-sm font-extrabold text-page disabled:opacity-40"
            >
              {guest ? 'Sign in with a team PIN to bet' : busy ? 'Placing…' : valid ? `Place $${stake} bet` : 'Place bet'}
            </button>
            <p className="text-center text-xs text-muted">
              {guest ? 'Guests can build slips but not place them.' : 'Bets are final once placed.'}
            </p>
          </form>
        )}
      </div>
    </div>
  );
}
