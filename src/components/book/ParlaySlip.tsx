'use client';

import { useState, type ReactNode } from 'react';
import { describeBet, freeParlayOffer, parlayRoom, winReturn, type BoardLine, type BookState } from '../../lib/book';
import { decimalOdds, formatPrice, PARLAY, parlayPrice, parlayQuote } from '../../lib/odds';
import type { Game, TeamInfo } from '../../lib/types';
import type { TeamLookup } from '../ui';
import { SignIn, type Act } from './Account';
import { bucks } from './parts';

const QUICK = [25, 50, 100];

/** Two or three game lines on one ticket. The database prices and checks it again. */
export function ParlaySlip({
  legs,
  guest = false,
  onSignIn,
  week,
  games,
  teams,
  teamList,
  state,
  blocked,
  act,
  onRemove,
  onAccept,
  onClear,
  onPlaced,
  onUseMatchup,
  toggle,
}: {
  legs: ReadonlyArray<{ line: BoardLine; seenPrice: number; seenLine: number | null }>;
  /** Someone outside the league: everything works but placing the parlay. */
  guest?: boolean;
  onSignIn?: () => void;
  week: number;
  games: readonly Game[];
  teams: TeamLookup;
  teamList: readonly TeamInfo[];
  state: BookState;
  /** Why one of the legs isn't allowed for this person, or null. */
  blocked: string | null;
  act: Act;
  onRemove: (key: string) => void;
  /** Takes the new prices after the lines move. */
  onAccept: () => void;
  onClear: () => void;
  onPlaced: () => void;
  /** Swaps the slip for one bet on the title matchup these two winners make. */
  onUseMatchup?: (line: BoardLine) => void;
  /** The parlay / singles switch, shown under the title. */
  toggle?: ReactNode;
}) {
  const [text, setText] = useState('');
  const [useFree, setUseFree] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const me = state.me;
  const enough = legs.length >= PARLAY.minLegs;
  const price = enough ? parlayPrice(legs.map((l) => l.line.price)) : null;
  // Two semifinal winners are exactly one title matchup, so that bet has one price: the matchup line's.
  const slots = legs.map((l) => games.find((g) => g.id === l.line.gameId)?.slot);
  const pair =
    legs.length === 2 &&
    legs.every((l) => l.line.market === 'moneyline') &&
    slots.includes('playoff-s1') &&
    slots.includes('playoff-s2')
      ? legs.map((l) => l.line.pick)
      : null;
  const matchup = pair
    ? state.board?.lines.find((l) => l.market === 'matchup' && pair.every((id) => l.pick.split('|').includes(id)))
    : undefined;
  // Why a parlay is refused: it would pay less than its best leg. Say what it would pay.
  const quote = enough && price === null ? parlayQuote(legs.map((l) => l.line.price)) : null;
  const best = legs.reduce<BoardLine | null>((b, l) => (b === null || decimalOdds(l.line.price) > decimalOdds(b.price) ? l.line : b), null);
  const moved = legs.some((l) => l.line.price !== l.seenPrice || l.line.line !== l.seenLine);
  const room = me ? parlayRoom(me.bets, week, state.settings) : state.settings.maxParlayStake;
  const most = me ? Math.floor(Math.min(room, me.available)) : room;
  // The week's free parlay: a fixed stake the house pays, for enough legs.
  const offer = me ? freeParlayOffer(state.settings, me.bets, week) : null;
  const free = offer !== null && useFree && legs.length >= offer.minLegs;
  const stake = free ? offer.stake : Number(text);
  const valid = free || (Number.isInteger(stake) && stake >= 1 && stake <= most);

  const place = async (event: { preventDefault: () => void }) => {
    event.preventDefault();
    if (guest) {
      onSignIn?.();
      return;
    }
    if (!valid || busy || price === null || !state.board) return;
    setBusy(true);
    setError('');
    const reply = await act('parlay', {
      boardId: state.board.id,
      legs: legs.map((l) => ({ key: l.line.key, price: l.line.price, line: l.line.line })),
      stake,
      price,
      ...(free ? { free: true } : {}),
    });
    setBusy(false);
    if (reply.error) setError(reply.error);
    else onPlaced();
  };

  return (
    <div
      role="dialog"
      aria-label="Parlay slip"
      className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-40 max-h-[60dvh] overflow-y-auto border-t-2 border-accent bg-card p-4 shadow-2xl shadow-black/70 lg:inset-x-auto lg:bottom-4 lg:right-4 lg:w-96 lg:rounded-xl lg:border-2"
    >
      <div className="mx-auto max-w-md">
        <div className="flex items-center gap-3">
          <p className="min-w-0 flex-1 font-bold">
            Parlay: {legs.length} {legs.length === 1 ? 'leg' : 'legs'}
          </p>
          {price !== null && !matchup && <span className="text-lg font-extrabold tabular-nums text-accent">{formatPrice(price)}</span>}
          <button type="button" aria-label="Clear slip" onClick={onClear} className="-m-2 min-h-10 min-w-10">
            ✕
          </button>
        </div>
        {toggle}
        <ul className="mt-1">
          {legs.map(({ line }) => {
            const leg = describeBet(line, week, games, (id) => teams[id].name);
            return (
              <li key={line.key} data-leg={line.key} className="flex items-center gap-2 border-t border-line">
                <span className="min-w-0 flex-1 truncate text-sm">{leg.title}</span>
                <span className="text-sm font-bold tabular-nums">{formatPrice(line.price)}</span>
                <button
                  type="button"
                  aria-label={`Remove ${leg.title}`}
                  onClick={() => onRemove(line.key)}
                  className="min-h-9 shrink-0 px-1 text-xs font-semibold text-muted underline"
                >
                  Remove
                </button>
              </li>
            );
          })}
        </ul>

        {!enough ? (
          <p className="mt-2 text-sm text-muted">Add a leg from another matchup.</p>
        ) : matchup && onUseMatchup ? (
          <div className="mt-2 space-y-2" data-matchup-swap>
            <p role="status" className="text-sm font-semibold text-bye">
              Both teams winning means they meet in the title game. That bet is the exact title matchup, one price
              whether you bet it here or in Futures.
            </p>
            <button
              type="button"
              onClick={() => onUseMatchup(matchup)}
              className="min-h-11 w-full rounded-lg bg-accent text-sm font-bold text-page"
            >
              Bet the title matchup at {formatPrice(matchup.price)}
            </button>
          </div>
        ) : price === null ? (
          <p role="status" className="mt-2 text-sm font-semibold text-bye">
            {quote !== null && best
              ? `As a parlay this pays ${formatPrice(quote)}, no better than ${formatPrice(best.price)} on its best leg. Bet that one by itself, or change a leg.`
              : 'This pays no more than its best leg. Bet that one by itself, or change a leg.'}
          </p>
        ) : blocked ? (
          <p className="mt-2 text-sm font-semibold text-bad">{blocked}</p>
        ) : !me && !guest ? (
          <div className="mt-3 border-t border-line pt-3">
            <SignIn teams={teamList} claimed={state.claimed} act={act} />
          </div>
        ) : moved ? (
          <div className="mt-2 space-y-2">
            <p role="status" className="text-sm font-semibold text-bye">
              A price or number changed since you picked it.
            </p>
            <button type="button" onClick={onAccept} className="min-h-11 w-full rounded-lg bg-raised text-sm font-bold">
              Use the new prices
            </button>
          </div>
        ) : most < 1 && !free && !(offer && legs.length >= offer.minLegs) ? (
          <p className="mt-2 text-sm font-semibold text-bad">
            {room < 1
              ? `You’ve used this week’s $${state.settings.maxParlayStake} parlay limit.`
              : 'You’re out of Wonk Bucks to bet right now.'}
          </p>
        ) : (
          <form onSubmit={place} className="mt-2 space-y-2">
            {offer && (
              <div data-free-toggle className="rounded-lg border border-in/60 px-3 py-2 text-sm">
                {legs.length >= offer.minLegs ? (
                  <label className="flex min-h-10 cursor-pointer items-center gap-3">
                    <input
                      type="checkbox"
                      checked={useFree}
                      onChange={(e) => {
                        setUseFree(e.target.checked);
                        setError('');
                      }}
                      className="h-5 w-5 accent-accent"
                    />
                    <span className="min-w-0 flex-1">
                      <strong className="text-in">Use my free ${offer.stake} parlay</strong>
                      <span className="block text-xs text-muted">
                        A win pays the profit. A loss costs nothing. One a week. No sell-back.
                      </span>
                    </span>
                  </label>
                ) : (
                  <p className="text-muted">
                    Add {offer.minLegs - legs.length} more {offer.minLegs - legs.length === 1 ? 'leg' : 'legs'} to use your free $
                    {offer.stake} parlay.
                  </p>
                )}
              </div>
            )}
            <div className={`flex items-center gap-2 ${free ? 'hidden' : ''}`}>
              <label className="flex min-h-11 w-28 shrink-0 items-center rounded-lg border border-faint/50 bg-page px-3">
                <span className="text-muted">$</span>
                <span className="sr-only">Parlay stake</span>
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
            {!free && (
              <p className="text-xs text-muted">
                ${state.settings.maxParlayStake} a week on parlays. You can put up to ${most} on this one.
              </p>
            )}
            {!free && text !== '' && !valid && <p className="text-sm font-semibold text-bad">Enter $1 to ${most}.</p>}
            {valid && price !== null && (
              <p className="flex justify-between text-sm">
                <span className="text-muted">
                  To win <strong className="text-in">{bucks(winReturn(stake, price) - stake)}</strong>
                </span>
                <span className="text-muted">
                  {free ? 'Costs' : 'Returns'}{' '}
                  <strong className="text-ink">{free ? bucks(0) : bucks(winReturn(stake, price))}</strong>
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
              {guest
                ? 'Sign in with a team PIN to bet'
                : busy
                  ? 'Placing…'
                  : free
                    ? `Place free $${stake} parlay`
                    : valid
                      ? `Place $${stake} parlay`
                      : 'Place parlay'}
            </button>
            {guest && <p className="text-center text-xs text-muted">Guests can build parlays but not place them.</p>}
          </form>
        )}
      </div>
    </div>
  );
}
