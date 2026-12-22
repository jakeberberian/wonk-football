'use client';

import { useState, type ReactNode } from 'react';
import { alreadyStaked, boostCap, describeBet, stakeCap, usedBoost, winReturn, type BoardLine, type BookState } from '../../lib/book';
import { formatLine, formatPrice, PARLAY } from '../../lib/odds';
import type { Game, TeamInfo } from '../../lib/types';
import type { TeamLookup } from '../ui';
import { SignIn, type Act } from './Account';
import { BetSlip } from './BetSlip';
import { ParlaySlip } from './ParlaySlip';
import { bucks } from './parts';

/** A line on the slip, with the price and number it had when it was tapped. */
export interface Pick {
  line: BoardLine;
  seenPrice: number;
  seenLine: number | null;
}

const PARLAY_MARKETS = ['moneyline', 'spread', 'total'];

/** Why these picks can't be one parlay, or null when they can. Needs at least two picks. */
export function parlayReason(picks: readonly Pick[]): string | null {
  if (picks.some((p) => !PARLAY_MARKETS.includes(p.line.market))) return 'Parlays use spreads, totals and moneylines.';
  if (new Set(picks.map((p) => p.line.gameId)).size !== picks.length) return 'Parlays take one pick from each matchup.';
  if (picks.length > PARLAY.maxLegs) return `Parlays stop at ${PARLAY.maxLegs} legs.`;
  return null;
}

/** Everything picked so far: one bet, a parlay, or several single bets. Parlay is the default for two or more. */
export function Slip({
  picks,
  asParlay,
  onAsParlay,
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
}: {
  picks: readonly Pick[];
  asParlay: boolean;
  onAsParlay: (on: boolean) => void;
  guest?: boolean;
  onSignIn?: () => void;
  week: number;
  games: readonly Game[];
  teams: TeamLookup;
  teamList: readonly TeamInfo[];
  state: BookState;
  blocked: (line: BoardLine) => string | null;
  act: Act;
  onRemove: (keys: readonly string[]) => void;
  /** Takes the new prices after the lines move. */
  onAccept: () => void;
  onClear: () => void;
  onPlaced: (message: string) => void;
  onUseMatchup?: (line: BoardLine) => void;
}) {
  if (picks.length === 0) return null;

  if (picks.length === 1) {
    const [only] = picks;
    return (
      <BetSlip
        key={only.line.key}
        line={only.line}
        seenPrice={only.seenPrice}
        seenLine={only.seenLine}
        guest={guest}
        onSignIn={onSignIn}
        week={week}
        games={games}
        teams={teams}
        teamList={teamList}
        state={state}
        blocked={blocked(only.line)}
        act={act}
        onClose={onClear}
        onPlaced={() => onPlaced('Bet placed. It’s in My Bets.')}
      />
    );
  }

  const reason = parlayReason(picks);
  const parlay = reason === null && asParlay;
  const toggle = (
    <div className="mt-2" data-slip-mode>
      <div role="group" aria-label="Bet type" className="grid grid-cols-2 gap-1 rounded-lg bg-raised p-1">
        {(
          [
            ['parlay', 'Parlay', reason === null],
            ['singles', `${picks.length} singles`, true],
          ] as const
        ).map(([id, label, enabled]) => {
          const on = id === 'parlay' ? parlay : !parlay;
          return (
            <button
              key={id}
              type="button"
              data-mode={id}
              aria-pressed={on}
              disabled={!enabled}
              onClick={() => onAsParlay(id === 'parlay')}
              className={`min-h-9 rounded-md text-sm font-semibold disabled:opacity-40 ${on ? 'bg-accent text-page' : 'text-ink'}`}
            >
              {label}
            </button>
          );
        })}
      </div>
      {reason !== null && (
        <p className="mt-1 text-xs text-muted" data-parlay-why>
          {reason}
        </p>
      )}
    </div>
  );

  if (parlay) {
    return (
      <ParlaySlip
        legs={picks}
        guest={guest}
        onSignIn={onSignIn}
        week={week}
        games={games}
        teams={teams}
        teamList={teamList}
        state={state}
        blocked={picks.map((p) => blocked(p.line)).find((r) => r !== null) ?? null}
        act={act}
        onRemove={(key) => onRemove([key])}
        onAccept={onAccept}
        onClear={onClear}
        onPlaced={() => onPlaced('Parlay placed. It’s in My Bets.')}
        onUseMatchup={onUseMatchup}
        toggle={toggle}
      />
    );
  }

  return (
    <SinglesSlip
      picks={picks}
      toggle={toggle}
      guest={guest}
      onSignIn={onSignIn}
      week={week}
      games={games}
      teams={teams}
      teamList={teamList}
      state={state}
      blocked={blocked}
      act={act}
      onRemove={onRemove}
      onAccept={onAccept}
      onClear={onClear}
      onPlaced={onPlaced}
    />
  );
}

/** Several picks as separate bets, each with its own stake. */
function SinglesSlip({
  picks,
  toggle,
  guest,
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
}: {
  picks: readonly Pick[];
  toggle: ReactNode;
  guest: boolean;
  onSignIn?: () => void;
  week: number;
  games: readonly Game[];
  teams: TeamLookup;
  teamList: readonly TeamInfo[];
  state: BookState;
  blocked: (line: BoardLine) => string | null;
  act: Act;
  onRemove: (keys: readonly string[]) => void;
  onAccept: () => void;
  onClear: () => void;
  onPlaced: (message: string) => void;
}) {
  const me = state.me;
  const [stakes, setStakes] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [boostKey, setBoostKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const boostOn = state.settings.boost?.enabled === true;
  const boostSpent = me ? usedBoost(me.bets, week) : false;

  const rows = picks.map((p) => {
    const { line } = p;
    const cap = stakeCap(line.market, state.settings);
    const boostable = boostOn && !boostSpent && line.boostPrice !== undefined && !line.suspended;
    const boosted = boostable && boostKey === line.key;
    const perBet = boosted ? boostCap(line, state.settings) : cap;
    const room = me ? Math.max(0, cap - alreadyStaked(me.bets, line, week)) : cap;
    const most = me
      ? Math.floor(Math.min(room, perBet, me.available, line.room ?? Infinity))
      : Math.min(perBet, line.room ?? perBet);
    const text = stakes[line.key] ?? '';
    const stake = Number(text);
    const valid = text !== '' && Number.isInteger(stake) && stake >= 1 && stake <= most;
    const reason = line.suspended ? (line.why ?? 'This line is down right now.') : blocked(line);
    return { p, line, cap, boostable, boosted, price: boosted ? (line.boostPrice ?? line.price) : line.price, most, text, stake, valid, reason };
  });
  const entered = rows.filter((r) => r.text !== '');
  const total = entered.reduce((sum, r) => sum + (r.valid ? r.stake : 0), 0);
  const anyBad = entered.some((r) => !r.valid || r.reason !== null);
  const over = me ? total > me.available : false;
  const placeable = entered.filter((r) => r.valid && r.reason === null);

  const place = async (event: { preventDefault: () => void }) => {
    event.preventDefault();
    if (guest) {
      onSignIn?.();
      return;
    }
    if (busy || !state.board || !placeable.length || anyBad || over) return;
    setBusy(true);
    const done: string[] = [];
    const failed: Record<string, string> = {};
    for (const r of placeable) {
      const reply = await act('bet', {
        boardId: state.board.id,
        key: r.line.key,
        stake: r.stake,
        price: r.line.price,
        line: r.line.line,
        ...(r.boosted ? { boost: true, boostPrice: r.line.boostPrice } : {}),
      });
      if (reply.error) failed[r.line.key] = reply.error;
      else done.push(r.line.key);
    }
    setBusy(false);
    setErrors(failed);
    if (done.length) {
      onRemove(done);
      setStakes((s) => Object.fromEntries(Object.entries(s).filter(([k]) => !done.includes(k))));
      if (!Object.keys(failed).length) {
        onPlaced(done.length === 1 ? 'Bet placed. It’s in My Bets.' : `${done.length} bets placed. They’re in My Bets.`);
      }
    }
  };

  const moved = picks.some((p) => p.line.price !== p.seenPrice || p.line.line !== p.seenLine);

  return (
    <div
      role="dialog"
      aria-label="Bet slip"
      className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-40 max-h-[72dvh] overflow-y-auto border-t-2 border-accent bg-card p-4 shadow-2xl shadow-black/70 lg:inset-x-auto lg:bottom-4 lg:right-4 lg:w-96 lg:rounded-xl lg:border-2"
    >
      <div className="mx-auto max-w-md">
        <div className="flex items-center gap-3">
          <p className="min-w-0 flex-1 font-bold">Bet slip: {picks.length} picks</p>
          <button type="button" aria-label="Clear slip" onClick={onClear} className="-m-2 min-h-10 min-w-10">
            ✕
          </button>
        </div>
        {toggle}
        {!me && !guest ? (
          <div className="mt-3 border-t border-line pt-3">
            <SignIn teams={teamList} claimed={state.claimed} act={act} />
          </div>
        ) : (
          <form onSubmit={place} className="mt-2 space-y-2">
            {moved && (
              <div className="space-y-2">
                <p role="status" className="text-sm font-semibold text-bye">
                  A price or number changed since you picked it.
                </p>
                <button type="button" onClick={onAccept} className="min-h-11 w-full rounded-lg bg-raised text-sm font-bold">
                  Use the new prices
                </button>
              </div>
            )}
            <ul>
              {rows.map((r) => {
                const { title, detail } = describeBet(r.line, week, games, (id) => teams[id].name);
                return (
                  <li key={r.line.key} data-single={r.line.key} className="space-y-1 border-t border-line py-2">
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold leading-tight">{title}</p>
                        <p className="text-xs text-muted">{detail}</p>
                      </div>
                      <span className="text-sm font-extrabold tabular-nums text-accent">{formatPrice(r.price)}</span>
                      <button
                        type="button"
                        aria-label={`Remove ${title}`}
                        onClick={() => onRemove([r.line.key])}
                        className="min-h-9 shrink-0 px-1 text-xs font-semibold text-muted underline"
                      >
                        Remove
                      </button>
                    </div>
                    {r.p.seenLine !== r.line.line && (
                      <p className="text-xs font-semibold text-bye">
                        The number moved from {r.p.seenLine === null ? '' : formatLine(r.p.seenLine)} to{' '}
                        {formatLine(r.line.line ?? 0)}.
                      </p>
                    )}
                    {r.reason ? (
                      <p className="text-sm font-semibold text-bad">{r.reason}</p>
                    ) : r.most < 1 ? (
                      <p className="text-sm font-semibold text-bad">
                        {me && me.available < 1 ? 'You’re out of Wonk Bucks to bet right now.' : `You’re at the $${r.cap} limit on this one.`}
                      </p>
                    ) : (
                      <div className="flex items-center gap-2">
                        <label className="flex min-h-10 w-24 shrink-0 items-center rounded-lg border border-faint/50 bg-page px-3">
                          <span className="text-muted">$</span>
                          <span className="sr-only">Stake on {title}</span>
                          <input
                            inputMode="numeric"
                            value={r.text}
                            onChange={(e) => {
                              const value = e.target.value.replace(/\D/g, '').slice(0, 4);
                              setStakes((s) => ({ ...s, [r.line.key]: value }));
                              setErrors((s) => ({ ...s, [r.line.key]: '' }));
                            }}
                            placeholder="0"
                            className="w-full bg-transparent pl-1 text-base font-bold outline-none"
                          />
                        </label>
                        <p className="min-w-0 flex-1 text-xs text-muted">
                          {r.valid ? (
                            <>
                              To win <strong className="text-in">{bucks(winReturn(r.stake, r.price) - r.stake)}</strong>
                            </>
                          ) : r.text !== '' ? (
                            <span className="font-semibold text-bad">Enter $1 to ${r.most}.</span>
                          ) : (
                            <>Up to ${r.most}</>
                          )}
                        </p>
                        {r.boostable && (
                          <label className="flex min-h-10 shrink-0 cursor-pointer items-center gap-1 text-xs font-semibold text-accent">
                            <input
                              type="checkbox"
                              data-single-boost={r.line.key}
                              checked={r.boosted}
                              onChange={(e) => {
                                setBoostKey(e.target.checked ? r.line.key : null);
                                const top = e.target.checked ? boostCap(r.line, state.settings) : r.cap;
                                if (r.stake > top) setStakes((s) => ({ ...s, [r.line.key]: String(top) }));
                              }}
                              className="h-4 w-4 accent-accent"
                            />
                            Boost +{r.line.boostPct ?? 25}%
                          </label>
                        )}
                      </div>
                    )}
                    {errors[r.line.key] && (
                      <p role="alert" className="text-sm font-semibold text-bad">
                        {errors[r.line.key]}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
            {over && <p className="text-sm font-semibold text-bad">That’s more than you have: ${me?.available.toFixed(2)}.</p>}
            <button
              type="submit"
              disabled={!guest && (busy || !placeable.length || anyBad || over)}
              className="min-h-11 w-full rounded-lg bg-accent text-sm font-extrabold text-page disabled:opacity-40"
            >
              {guest
                ? 'Sign in with a team PIN to bet'
                : busy
                  ? 'Placing…'
                  : placeable.length
                    ? `Place ${placeable.length} ${placeable.length === 1 ? 'bet' : 'bets'} · $${total}`
                    : 'Enter a stake to place'}
            </button>
            <p className="text-center text-xs text-muted">
              {guest ? 'Guests can build slips but not place them.' : 'Bets are final once placed. Leave a stake empty to skip that pick.'}
            </p>
          </form>
        )}
      </div>
    </div>
  );
}
