'use client';

import { useState } from 'react';
import type { Reply } from '../../hooks/useBook';
import { describeBet, WEEK_MARKETS, type BoardChanges, type BoardLine, type BookState } from '../../lib/book';
import { formatPrice } from '../../lib/odds';
import type { Game } from '../../lib/types';
import { Segmented, type TeamLookup } from '../ui';
import { BetFact, Liabilities, needsLines, OddsHistory, People, PRIMARY, WhatMoved, type Act } from './Account';
import { Bookmaker } from './Bookmaker';

type Section = 'overview' | 'lines' | 'bets' | 'people';
type BetView = 'open' | 'every' | 'moves';

/** The commissioner's workspace: post lines, watch liabilities and odds, see every bet, manage people. */
export function BetManager({
  state,
  teams,
  games,
  act,
  onPost,
  canPrice,
  changes,
}: {
  state: BookState;
  teams: TeamLookup;
  games: readonly Game[];
  act: Act;
  onPost: () => Promise<Reply>;
  canPrice: boolean;
  /** What a re-post would move, or null when nothing is up to compare with. */
  changes: BoardChanges | null;
}) {
  // With no lines up yet, start where the work is, and stay there after posting.
  const [section, setChosen] = useState<Section>(() => (needsLines(state) ? 'lines' : 'overview'));

  return (
    <div className="space-y-4" data-bet-manager>
      <Segmented
        label="Bet Manager sections"
        value={section}
        onChange={setChosen}
        compact
        options={[
          { value: 'overview', label: 'Overview' },
          { value: 'lines', label: needsLines(state) ? 'Lines •' : 'Lines' },
          { value: 'bets', label: 'Bets' },
          { value: 'people', label: 'People' },
        ]}
      />
      {section === 'overview' && <Bookmaker state={state} games={games} teams={teams} act={act} />}
      {section === 'lines' && (
        <div className="space-y-5">
          <PostLines state={state} onPost={onPost} canPrice={canPrice} changes={changes} />
          <BetOfTheWeekSetup state={state} teams={teams} games={games} act={act} />
          <LineRules state={state} act={act} />
        </div>
      )}
      {section === 'bets' && <Bets state={state} teams={teams} games={games} act={act} />}
      {section === 'people' && <People teams={teams} act={act} me={state.me?.teamId ?? ''} />}
    </div>
  );
}

function PostLines({
  state,
  onPost,
  canPrice,
  changes,
}: {
  state: BookState;
  onPost: () => Promise<Reply>;
  canPrice: boolean;
  changes: BoardChanges | null;
}) {
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const week = state.nextWeek;
  const beforeCutoff = state.nextClosesAt !== null && new Date(state.now) < new Date(state.nextClosesAt);
  const current = state.board !== null && !state.board.stale && state.board.week === week;

  const post = async () => {
    setBusy(true);
    const reply = await onPost();
    setBusy(false);
    setMessage(reply.error ? { text: reply.error, bad: true } : { text: `Week ${week} lines are up.`, bad: false });
  };

  if (week === null || !beforeCutoff) {
    return (
      <p className="text-sm text-muted">
        {week === null
          ? 'No games are waiting. Enter the next matchups to open another week.'
          : `Week ${week} has closed. Post again once its final scores are in.`}
      </p>
    );
  }
  return (
    <div className="space-y-3" data-post-section>
      {current && changes && <WhatMoved changes={changes} />}
      <button type="button" onClick={post} disabled={busy || !canPrice} className={PRIMARY}>
        {busy
          ? 'Posting…'
          : !canPrice
            ? 'Working out prices…'
            : current
              ? `Re-post Week ${week} at today’s prices`
              : `Post Week ${week} lines`}
      </button>
      <p className="text-sm text-muted">
        Enter all of the last week’s final scores first, and wait a minute for the site to pick them up. Bets already
        placed keep their price.
      </p>
      {message && (
        <p role="status" className={`text-sm font-semibold ${message.bad ? 'text-bad' : 'text-in'}`}>
          {message.text}
        </p>
      )}
    </div>
  );
}

/** The two switches that decide how the book protects itself. */
/** Pick the one line that pays a boosted price this week. One bet each, never above $100. */
function BetOfTheWeekSetup({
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
  const board = state.board;
  const week = board?.week ?? null;
  const live = state.settings.boost && state.settings.boost.week === week ? state.settings.boost : null;
  const [key, setKey] = useState(live?.key ?? '');
  const [pct, setPct] = useState(String(live?.pct ?? 25));
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  if (!board || week === null || board.stale) {
    return (
      <section data-botw-setup aria-label="Bet of the week">
        <h3 className="text-sm font-bold">Bet of the week</h3>
        <p className="mt-1 text-xs text-muted">Post this week’s lines first, then pick the bet.</p>
      </section>
    );
  }
  const name = (id: string) => teams[id].name;
  const words = (l: BoardLine) => describeBet(l, week, games, name).title;
  const eligible = board.lines.filter((l) => l.gameId !== null || (WEEK_MARKETS as readonly string[]).includes(l.market));
  const groups = new Map<string, BoardLine[]>();
  for (const l of eligible) {
    const g = l.gameId ? games.find((x) => x.id === l.gameId) : undefined;
    const label = g ? `${name(g.teamAId)} vs ${name(g.teamBId)}` : 'Whole week';
    groups.set(label, [...(groups.get(label) ?? []), l]);
  }
  const current = live ? board.lines.find((l) => l.key === live.key) : undefined;
  const save = async (next: string) => {
    const reply = await act('boostset', { key: next, pct: Number(pct) });
    setMessage(
      reply.error
        ? { text: reply.error, bad: true }
        : { text: next ? 'The bet of the week is on.' : 'The bet of the week is off.', bad: false },
    );
    if (!next) setKey('');
  };
  return (
    <section data-botw-setup aria-label="Bet of the week" className="space-y-2">
      <h3 className="text-sm font-bold">Bet of the week</h3>
      <p className="text-xs text-muted">
        One line pays a better price. Everyone gets one bet on it, up to $100. It can’t go in a parlay or be sold back.
      </p>
      {current && live && (
        <p className="text-sm" data-botw-live>
          On now: <strong>{words(current)}</strong> at {formatPrice(current.price)} ({live.pct}% boost)
        </p>
      )}
      <label className="block text-xs text-muted">
        Line
        <select
          value={key}
          onChange={(e) => setKey(e.target.value)}
          data-botw-line
          className="mt-1 min-h-11 w-full rounded-lg border border-faint/50 bg-page px-2 text-sm text-ink"
        >
          <option value="">Choose a line</option>
          {[...groups].map(([label, rows]) => (
            <optgroup key={label} label={label}>
              {rows.map((l) => (
                <option key={l.key} value={l.key}>
                  {words(l)} ({formatPrice(l.price)})
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      <label className="block text-xs text-muted">
        Boost
        <select
          value={pct}
          onChange={(e) => setPct(e.target.value)}
          data-botw-pct
          className="mt-1 min-h-11 w-full rounded-lg border border-faint/50 bg-page px-2 text-sm text-ink"
        >
          {[10, 20, 25, 30, 40, 50].map((p) => (
            <option key={p} value={p}>
              {p}% more profit
            </option>
          ))}
        </select>
      </label>
      <div className="flex gap-2">
        <button type="button" data-botw-save disabled={!key} onClick={() => void save(key)} className={`${PRIMARY} flex-1`}>
          {live ? 'Change it' : 'Turn it on'}
        </button>
        {live && (
          <button
            type="button"
            data-botw-clear
            onClick={() => void save('')}
            className="min-h-11 rounded-lg bg-raised px-4 text-sm font-semibold"
          >
            Take it off
          </button>
        )}
      </div>
      {message && (
        <p role="status" className={`text-sm font-semibold ${message.bad ? 'text-bad' : 'text-in'}`}>
          {message.text}
        </p>
      )}
    </section>
  );
}

function LineRules({ state, act }: { state: BookState; act: Act }) {
  const cashout = state.settings.cashout?.enabled !== false;
  const risk = state.settings.risk?.enabled !== false;
  const row = 'flex items-center justify-between gap-3 border-t border-line py-2';
  return (
    <section data-line-rules aria-label="Line rules">
      <h3 className="text-sm font-bold">Protect the book</h3>
      <div className={row}>
        <p className="min-w-0 text-sm">
          <span className="block font-semibold">Risk rules</span>
          <span className="block text-xs text-muted">
            Shorten, cap and take down lines on their own when too much money piles up on one side.
          </span>
        </p>
        <button
          type="button"
          aria-pressed={risk}
          data-risk-switch
          onClick={() => void act('riskset', { enabled: !risk })}
          className="min-h-10 shrink-0 rounded-full border border-line px-4 text-sm font-bold"
        >
          {risk ? 'On' : 'Off'}
        </button>
      </div>
      <div className={row}>
        <p className="min-w-0 text-sm">
          <span className="block font-semibold">Sell-back</span>
          <span className="block text-xs text-muted">
            Bettors can sell weekly bets back for 20% off. Season-long lines get their own “buying back” switch under Bets.
          </span>
        </p>
        <button
          type="button"
          aria-pressed={cashout}
          data-cashout-switch
          onClick={() => void act('cashoutset', { enabled: !cashout })}
          className="min-h-10 shrink-0 rounded-full border border-line px-4 text-sm font-bold"
        >
          {cashout ? 'On' : 'Off'}
        </button>
      </div>
    </section>
  );
}

/** Everything about bets in one place: what is riding on each line, every bet, and how lines have moved. */
function Bets({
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
  const [view, setView] = useState<BetView>('open');
  return (
    <div className="space-y-3" data-bets-section>
      <Segmented
        label="Bets views"
        value={view}
        onChange={setView}
        compact
        options={[
          { value: 'open', label: 'By line' },
          { value: 'every', label: 'Every bet' },
          { value: 'moves', label: 'Line moves' },
        ]}
      />
      {view === 'open' && (
        <div data-liability-section>
          <Liabilities
            teams={teams}
            games={games}
            act={act}
            board={state.board?.lines ?? []}
            bought={state.settings.cashout?.futures ?? []}
            held={state.settings.risk?.hold ?? []}
          />
        </div>
      )}
      {view === 'every' && <BetFact act={act} teams={teams} games={games} />}
      {view === 'moves' && <OddsHistory teams={teams} games={games} act={act} />}
    </div>
  );
}
