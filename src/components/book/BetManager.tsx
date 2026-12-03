'use client';

import { useState } from 'react';
import type { Reply } from '../../hooks/useBook';
import { WEEK_MARKETS, type BoardChanges, type BookState } from '../../lib/book';
import type { Game } from '../../lib/types';
import { Segmented, type TeamLookup } from '../ui';
import { BetFact, Liabilities, needsLines, OddsHistory, People, PRIMARY, WhatMoved, type Act } from './Account';
import { Bookmaker } from './Bookmaker';
import { ExposureView } from './Exposure';

type Section = 'overview' | 'lines' | 'bets' | 'people';
type BetView = 'all' | 'risk' | 'market' | 'pick' | 'rooting';
type LinesView = 'post' | 'controls' | 'history';

/** The commissioner's workspace: post lines, watch liabilities and odds, see every bet, manage people. */
export function BetManager({
  state,
  teams,
  games,
  act,
  onPost,
  canPrice,
  changes,
  rosterAsOf,
}: {
  state: BookState;
  teams: TeamLookup;
  games: readonly Game[];
  act: Act;
  onPost: () => Promise<Reply>;
  canPrice: boolean;
  /** What a re-post would move, or null when nothing is up to compare with. */
  changes: BoardChanges | null;
  /** The day the rosters behind the prices were read. */
  rosterAsOf: string | null;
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
        <Lines
          state={state}
          teams={teams}
          games={games}
          act={act}
          onPost={onPost}
          canPrice={canPrice}
          changes={changes}
          rosterAsOf={rosterAsOf}
        />
      )}
      {section === 'bets' && <Bets state={state} teams={teams} games={games} act={act} />}
      {section === 'people' && <People teams={teams} act={act} me={state.me?.teamId ?? ''} />}
    </div>
  );
}

/** Everything about the lines, in three views: post them, set the rules, look back at how they moved. */
function Lines({
  state,
  teams,
  games,
  act,
  onPost,
  canPrice,
  changes,
  rosterAsOf,
}: {
  state: BookState;
  teams: TeamLookup;
  games: readonly Game[];
  act: Act;
  onPost: () => Promise<Reply>;
  canPrice: boolean;
  changes: BoardChanges | null;
  rosterAsOf: string | null;
}) {
  const [view, setView] = useState<LinesView>('post');
  return (
    <div className="space-y-4" data-lines-section>
      <Segmented
        label="Lines views"
        value={view}
        onChange={setView}
        compact
        options={[
          { value: 'post', label: 'Post' },
          { value: 'controls', label: 'Controls' },
          { value: 'history', label: 'History' },
        ]}
      />
      {view === 'post' && (
        <PostLines state={state} onPost={onPost} canPrice={canPrice} rosterAsOf={rosterAsOf} />
      )}
      {view === 'controls' && (
        <div className="space-y-5">
          <HoldGames state={state} teams={teams} games={games} act={act} />
          <BoostSetup state={state} act={act} />
          <LineRules state={state} act={act} />
        </div>
      )}
      {view === 'history' && (
        <div className="space-y-4" data-lines-history>
          {changes && changes.count > 0 && <WhatMoved changes={changes} />}
          <OddsHistory teams={teams} games={games} act={act} />
        </div>
      )}
    </div>
  );
}

function PostLines({
  state,
  onPost,
  canPrice,
  rosterAsOf,
}: {
  state: BookState;
  onPost: () => Promise<Reply>;
  canPrice: boolean;
  rosterAsOf: string | null;
}) {
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const roster = rosterAge(rosterAsOf);
  const week = state.nextWeek;
  const beforeCutoff = state.nextClosesAt !== null && new Date(state.now) < new Date(state.nextClosesAt);
  const current = state.board !== null && !state.board.stale && state.board.week === week;

  const post = async () => {
    setConfirming(false);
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
      <p
        data-roster-age
        className={`text-sm ${roster.stale ? 'font-semibold text-bye' : 'text-muted'}`}
      >
        {roster.text}
      </p>
      {confirming ? (
        <div data-roster-confirm className="space-y-2 rounded-lg border border-bye/60 p-3">
          <p className="text-sm font-semibold">
            {roster.asOf
              ? `The roster read is from ${roster.label}, so injury news since then isn’t in these prices. Post anyway?`
              : 'There is no roster read, so these prices use scoring history only. Post anyway?'}
          </p>
          <div className="flex gap-2">
            <button type="button" data-roster-post onClick={post} disabled={busy} className={PRIMARY}>
              Post anyway
            </button>
            <button
              type="button"
              data-roster-cancel
              onClick={() => setConfirming(false)}
              className="min-h-11 rounded-lg bg-raised px-4 text-sm font-semibold"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          data-post
          onClick={() => (roster.stale ? setConfirming(true) : void post())}
          disabled={busy || !canPrice}
          className={PRIMARY}
        >
          {busy
            ? 'Posting…'
            : !canPrice
              ? 'Working out prices…'
              : current
                ? `Re-post Week ${week} at today’s prices`
                : `Post Week ${week} lines`}
        </button>
      )}
      <p className="text-xs text-muted">Enter last week’s final scores first. Bets already placed keep their price.</p>
      {message && (
        <p role="status" className={`text-sm font-semibold ${message.bad ? 'text-bad' : 'text-in'}`}>
          {message.text}
        </p>
      )}
    </div>
  );
}

/** How old the roster read is, in words, and whether to stop and ask before posting off it. */
function rosterAge(asOf: string | null): { asOf: string | null; label: string; text: string; stale: boolean } {
  const read = asOf ? new Date(`${asOf}T12:00:00Z`) : null;
  if (!asOf || !read || Number.isNaN(read.getTime())) {
    return { asOf: null, label: '', text: 'No roster read is loaded.', stale: true };
  }
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const days = Math.round((new Date(`${today}T12:00:00Z`).getTime() - read.getTime()) / 86_400_000);
  const label = read.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  if (days <= 0) return { asOf, label, text: `Roster read: ${label}, today.`, stale: false };
  return {
    asOf,
    label,
    text: `Roster read: ${label}, ${days === 1 ? '1 day' : `${days} days`} old. Check injury news first.`,
    stale: true,
  };
}

/** Take a whole game (or the weekly props) down in one tap, for injury news or a late lineup change. */
function HoldGames({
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
  const held = state.settings.risk?.holdGames ?? [];
  const [error, setError] = useState('');
  if (!board || board.stale) return null;
  const ids = [...new Set(board.lines.map((l) => l.gameId).filter((id): id is string => id !== null))];
  const rows = [
    ...games
      .filter((g) => ids.includes(g.id))
      .map((g) => ({ id: g.id, label: `${teams[g.teamAId].name} vs ${teams[g.teamBId].name}` })),
    ...(board.lines.some((l) => l.gameId === null && (WEEK_MARKETS as readonly string[]).includes(l.market))
      ? [{ id: 'week', label: 'Weekly props' }]
      : []),
  ];
  if (!rows.length) return null;
  const toggle = async (id: string) => {
    const next = held.includes(id) ? held.filter((x) => x !== id) : [...held, id];
    const reply = await act('riskset', { holdGames: next });
    setError(reply.error ?? '');
  };
  return (
    <section data-hold-games aria-label="Take a game down">
      <h3 className="text-sm font-bold">Take a game down</h3>
      <p className="text-xs text-muted">Pulls every line in the game until you put it back. Placed bets stand.</p>
      <ul className="mt-1">
        {rows.map((r) => {
          const down = held.includes(r.id);
          return (
            <li key={r.id} className="flex items-center justify-between gap-3 border-t border-line py-2">
              <span className="min-w-0 text-sm font-semibold">{r.label}</span>
              <button
                type="button"
                aria-pressed={down}
                data-hold-game={r.id}
                onClick={() => void toggle(r.id)}
                className={`min-h-10 shrink-0 rounded-full border px-4 text-sm font-bold ${down ? 'border-bad text-bad' : 'border-line text-muted'}`}
              >
                {down ? 'Put back' : 'Take down'}
              </button>
            </li>
          );
        })}
      </ul>
      {error && <p className="text-sm font-semibold text-bad">{error}</p>}
    </section>
  );
}

/** The weekly boost token: on or off, how much bigger the win is, and the biggest bet it covers. */
function BoostSetup({ state, act }: { state: BookState; act: Act }) {
  const live = state.settings.boost;
  const [enabled, setEnabled] = useState(live?.enabled === true);
  const [pct, setPct] = useState(String(live?.pct ?? 25));
  const [maxStake, setMaxStake] = useState(String(live?.maxStake ?? 25));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const save = async (on: boolean) => {
    setBusy(true);
    const reply = await act('boostset', { enabled: on, pct: Number(pct), maxStake: Number(maxStake) });
    setBusy(false);
    if (reply.error) setMessage({ text: reply.error, bad: true });
    else {
      setEnabled(on);
      setMessage({ text: on ? 'The boost is on.' : 'The boost is off.', bad: false });
    }
  };
  const field = 'mt-1 min-h-11 w-full rounded-lg border border-faint/50 bg-page px-2 text-sm text-ink';
  return (
    <section data-boost-setup aria-label="Weekly boost" className="space-y-2">
      <h3 className="text-sm font-bold">Weekly boost</h3>
      <p className="text-xs text-muted">
        One per person per week, on a single bet up to ${maxStake}. Not for parlays or sell-back.
      </p>
      <p className="text-sm" data-boost-live>
        {enabled ? <strong className="text-in">On: +{live?.pct ?? pct}% on the win</strong> : <strong>Off</strong>}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-xs text-muted">
          Boost
          <select value={pct} onChange={(e) => setPct(e.target.value)} data-boost-pct className={field}>
            {[10, 20, 25, 30, 40, 50].map((p) => (
              <option key={p} value={p}>
                {p}% more win
              </option>
            ))}
          </select>
        </label>
        <label className="block text-xs text-muted">
          Biggest bet
          <select value={maxStake} onChange={(e) => setMaxStake(e.target.value)} data-boost-max className={field}>
            {[10, 25, 50, 100].map((p) => (
              <option key={p} value={p}>
                ${p}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="flex gap-2">
        <button type="button" data-boost-save disabled={busy} onClick={() => save(true)} className={PRIMARY}>
          {enabled ? 'Save boost' : 'Turn boost on'}
        </button>
        {enabled && (
          <button
            type="button"
            data-boost-off
            disabled={busy}
            onClick={() => save(false)}
            className="min-h-11 rounded-lg bg-raised px-4 text-sm font-semibold disabled:opacity-40"
          >
            Turn off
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

/** The two switches that decide how the book protects itself. */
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
            Shortens, caps and pulls lines when money piles up on one side.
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
            Weekly bets can be sold back for 20% off.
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

/** Every bet, newest first, and the book's open money seen four ways: risk, by market, by pick and by outcome. */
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
  const [view, setView] = useState<BetView>('all');
  return (
    <div className="space-y-3" data-bets-section>
      <Segmented
        label="Bets views"
        value={view}
        onChange={setView}
        compact
        options={[
          { value: 'all', label: 'All bets' },
          { value: 'risk', label: 'Risk' },
          { value: 'market', label: 'By market' },
          { value: 'pick', label: 'By pick' },
          { value: 'rooting', label: 'Rooting' },
        ]}
      />
      {view === 'all' && <BetFact act={act} teams={teams} games={games} />}
      {view === 'risk' && (
        <div className="space-y-4" data-liability-section>
          <ExposureView kind="flags" state={state} teams={teams} games={games} act={act} />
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
      {view === 'market' && <ExposureView kind="market" state={state} teams={teams} games={games} act={act} />}
      {view === 'pick' && <ExposureView kind="pick" state={state} teams={teams} games={games} act={act} />}
      {view === 'rooting' && <ExposureView kind="rooting" state={state} teams={teams} games={games} act={act} />}
    </div>
  );
}
