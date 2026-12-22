'use client';

import { useEffect, useState, type ReactNode } from 'react';
import type { Reply } from '../../hooks/useBook';
import {
  FUTURE_MARKETS,
  SEASON_MARKETS,
  SPECIAL_MARKETS,
  WEEK_MARKETS,
  type BoardChanges,
  type BoardLine,
  type BookState,
} from '../../lib/book';
import type { Game } from '../../lib/types';
import { Segmented, type TeamLookup } from '../ui';
import { BetFact, needsLines, People, PRIMARY, WhatMoved, type Act } from './Account';
import { riskLimits } from '../../lib/bookmaker';
import { Bookmaker, RiskStatus } from './Bookmaker';
import { ExposurePage } from './Exposure';
import { Prices } from './Prices';

type Section = 'risk' | 'lines' | 'bets' | 'people';
type Panel = 'stop' | 'rules' | null;

/** A full-screen page over the Book, for the things you open now and then. */
function Sheet({ id, title, onClose, children }: { id: string; title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-label={title} data-sheet={id} className="fixed inset-0 z-50 overflow-y-auto bg-page">
      <div className="mx-auto max-w-2xl p-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-extrabold">{title}</h2>
          <button
            type="button"
            data-sheet-close
            onClick={onClose}
            className="min-h-11 rounded-full border border-line px-4 text-sm font-bold"
          >
            Close
          </button>
        </div>
        <div className="mt-3 space-y-5">{children}</div>
      </div>
    </div>
  );
}

const ICON = 'relative grid size-11 shrink-0 place-items-center rounded-full border';

/** The commissioner's workspace: every bet, and the lines. */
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
  // With no lines up yet, start where the work is. Otherwise start on the risk.
  const [section, setChosen] = useState<Section>(() => (needsLines(state) ? 'lines' : 'risk'));
  const [panel, setPanel] = useState<Panel>(null);
  const risk = state.settings.risk;
  const held = (risk?.hold?.length ?? 0) + (risk?.holdGames?.length ?? 0);
  const closePanel = () => setPanel(null);

  return (
    <div className="space-y-4" data-bet-manager>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <Segmented
            label="Bet Manager sections"
            value={section}
            onChange={setChosen}
            compact
            options={[
              { value: 'risk', label: 'Risk' },
              { value: 'lines', label: needsLines(state) ? 'Lines •' : 'Lines' },
              { value: 'bets', label: 'Bets' },
              { value: 'people', label: 'People' },
            ]}
          />
        </div>
        <button
          type="button"
          data-stop
          aria-label={held ? `Take lines down (${held} held)` : 'Take lines down'}
          onClick={() => setPanel('stop')}
          className={`${ICON} border-bad text-bad ${held ? 'bg-bad-soft' : ''}`}
        >
          <svg viewBox="0 0 24 24" className="size-6" aria-hidden="true">
            <path d="M8.2 2h7.6L22 8.2v7.6L15.8 22H8.2L2 15.8V8.2z" fill="currentColor" />
            <rect x="7" y="10.5" width="10" height="3" rx="1.2" fill="var(--color-page)" />
          </svg>
          {held > 0 && (
            <span className="absolute -right-1 -top-1 grid min-w-5 place-items-center rounded-full bg-bad px-1 text-[11px] font-extrabold text-page">
              {held}
            </span>
          )}
        </button>
        <button
          type="button"
          data-rules
          aria-label="Rules"
          onClick={() => setPanel('rules')}
          className={`${ICON} border-line text-muted`}
        >
          <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="12" cy="12" r="3.2" />
            <path d="M19.4 13.5a7.7 7.7 0 0 0 0-3l2-1.5-2-3.4-2.3.9a7.6 7.6 0 0 0-2.6-1.5L14 2.5h-4l-.5 2.5a7.6 7.6 0 0 0-2.6 1.5l-2.3-.9-2 3.4 2 1.5a7.7 7.7 0 0 0 0 3l-2 1.5 2 3.4 2.3-.9a7.6 7.6 0 0 0 2.6 1.5l.5 2.5h4l.5-2.5a7.6 7.6 0 0 0 2.6-1.5l2.3.9 2-3.4z" />
          </svg>
        </button>
      </div>

      {panel === 'stop' && (
        <Sheet id="stop" title="Take lines down" onClose={closePanel}>
          <TakeDown state={state} teams={teams} games={games} act={act} />
        </Sheet>
      )}
      {panel === 'rules' && (
        <Sheet id="rules" title="Rules" onClose={closePanel}>
          <Rules state={state} teams={teams} games={games} act={act} />
        </Sheet>
      )}

      {section === 'risk' && (
        <Bookmaker
          state={state}
          games={games}
          teams={teams}
          act={act}
          between={<ExposurePage state={state} teams={teams} games={games} act={act} />}
        />
      )}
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
      {section === 'bets' && <BetFact act={act} teams={teams} games={games} />}
      {section === 'people' && <People teams={teams} act={act} me={state.me?.teamId ?? ''} state={state} />}
    </div>
  );
}

/** Stake and risk limits, the switches, and the lines the rules have touched. The one place for settings. */
function Rules({ state, teams, games, act }: { state: BookState; teams: TeamLookup; games: readonly Game[]; act: Act }) {
  const s = state.settings;
  const name = (id: string) => teams[id]?.name ?? id;
  return (
    <>
      <LineRules state={state} act={act} />
      <section data-stake-limits>
        <h3 className="text-sm font-bold">Bet limits</h3>
        <p className="text-sm text-muted">
          ${s.maxStake} on a game line, ${s.maxPropStake} on a weekly prop, ${s.maxFutureStake ?? 250} on a season-long pick, ${s.maxParlayStake} on a parlay.
        </p>
      </section>
      <BoostSetup state={state} act={act} />
      <FreeParlaySetup state={state} act={act} />
      <RiskStatus
        board={state.board?.lines ?? []}
        limits={riskLimits(state.settings)}
        games={games}
        name={name}
        held={state.settings.risk?.hold ?? []}
      />
    </>
  );
}

/** The lines: post them, see where every selection opened and sits now, and set the rules. */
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
  return (
    <div className="space-y-5" data-lines-section>
      <PostLines state={state} onPost={onPost} canPrice={canPrice} rosterAsOf={rosterAsOf} />
      {changes && changes.count > 0 && state.board && !state.board.stale && (
        <details data-if-repost>
          <summary className="min-h-10 cursor-pointer py-2 text-sm font-semibold text-muted">
            If you re-post · {changes.count} {changes.count === 1 ? 'line moves' : 'lines move'}
          </summary>
          <WhatMoved changes={changes} />
        </details>
      )}
      <Prices state={state} teams={teams} games={games} act={act} />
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

/** Short names for the season-long markets. */
const PILLS: Record<string, string> = {
  champion: 'Champion',
  final: 'Title game',
  matchup: 'Matchup',
  bracket_winner: 'Wonk Bracket',
  playoffs: 'Playoffs',
  top_seed: '#1 seed',
  bye: 'Bye',
  points_leader: 'Points',
  consolation: 'Consolation',
  mile: 'Mile',
  season_wins: 'Win totals',
  season_rank: 'Standing',
  season_finish: 'Exact finish',
  record_leader: 'Best record',
  biggest_mover: 'Biggest mover',
  specials: 'Specials',
};

interface Group {
  id: string;
  kind: 'game' | 'week' | 'market';
  label: string;
  lines: BoardLine[];
}

/** Every game, the weekly props and each season-long market, down or back up in one tap. */
function TakeDown({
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
  const heldGames = state.settings.risk?.holdGames ?? [];
  const heldLines = state.settings.risk?.hold ?? [];
  const [error, setError] = useState('');
  if (!board || board.stale) return <p className="text-sm text-muted">No lines are up to take down.</p>;

  const isWeekly = (l: BoardLine) => l.gameId === null && (WEEK_MARKETS as readonly string[]).includes(l.market);
  const groups: Group[] = [
    ...games
      .filter((g) => board.lines.some((l) => l.gameId === g.id))
      .map<Group>((g) => ({
        id: g.id,
        kind: 'game',
        label: `${teams[g.teamAId].name} vs ${teams[g.teamBId].name}`,
        lines: board.lines.filter((l) => l.gameId === g.id),
      })),
    ...(board.lines.some(isWeekly)
      ? [{ id: 'week', kind: 'week' as const, label: 'Weekly props', lines: board.lines.filter(isWeekly) }]
      : []),
  ];
  const seasonKinds: string[] = [...FUTURE_MARKETS, ...SEASON_MARKETS, 'specials'];
  const seasonGroups = seasonKinds.flatMap<Group>((m) => {
    const lines = board.lines.filter((l) =>
      m === 'specials' ? (SPECIAL_MARKETS as readonly string[]).includes(l.market) : l.gameId === null && l.market === m,
    );
    return lines.length ? [{ id: m, kind: 'market', label: PILLS[m], lines }] : [];
  });

  const down = (g: Group) =>
    g.kind === 'market' ? g.lines.every((l) => heldLines.includes(l.key)) : heldGames.includes(g.id);
  const full = (g: Group) => !down(g) && g.lines.some((l) => l.suspended);
  const near = (g: Group) => !down(g) && !full(g) && g.lines.some((l) => l.room !== undefined);
  const everything = [...groups, ...seasonGroups];
  const allDown = everything.length > 0 && everything.every(down);

  const send = async (payload: { holdGames?: string[]; hold?: string[] }) => {
    const reply = await act('riskset', payload);
    setError(reply.error ?? '');
  };
  const toggle = (g: Group) => {
    if (g.kind === 'market') {
      const keys = g.lines.map((l) => l.key);
      return send({ hold: down(g) ? heldLines.filter((k) => !keys.includes(k)) : [...new Set([...heldLines, ...keys])] });
    }
    return send({ holdGames: down(g) ? heldGames.filter((x) => x !== g.id) : [...heldGames, g.id] });
  };
  const everyone = () => {
    if (allDown) {
      const keys = new Set(seasonGroups.flatMap((g) => g.lines.map((l) => l.key)));
      return send({ holdGames: heldGames.filter((x) => !groups.some((g) => g.id === x)), hold: heldLines.filter((k) => !keys.has(k)) });
    }
    return send({
      holdGames: [...new Set([...heldGames, ...groups.map((g) => g.id)])],
      hold: [...new Set([...heldLines, ...seasonGroups.flatMap((g) => g.lines.map((l) => l.key))])],
    });
  };
  const note = (g: Group) => (down(g) ? 'Down' : full(g) ? 'Full' : near(g) ? 'Near limit' : `${g.lines.length} lines`);
  const tone = (g: Group) =>
    down(g) ? 'border-bad text-bad' : full(g) || near(g) ? 'border-bye text-bye' : 'border-line text-ink';

  return (
    <section data-hold-games aria-label="Take lines down">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-bold">Take down</h3>
        <button
          type="button"
          data-hold-all
          aria-pressed={allDown}
          onClick={() => void everyone()}
          className="min-h-9 rounded-full border border-line px-3 text-xs font-bold text-muted"
        >
          {allDown ? 'Put everything back' : 'Take everything down'}
        </button>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2">
        {groups.map((g) => (
          <button
            key={g.id}
            type="button"
            aria-pressed={down(g)}
            data-hold-game={g.id}
            onClick={() => void toggle(g)}
            className={`flex min-h-12 flex-col items-start justify-center rounded-lg border px-3 text-left ${tone(g)}`}
          >
            <span className="line-clamp-2 text-sm font-semibold leading-tight">{g.label}</span>
            <span className="text-xs">{note(g)}</span>
          </button>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-2" data-hold-markets>
        {seasonGroups.map((g) => (
          <button
            key={g.id}
            type="button"
            aria-pressed={down(g)}
            data-hold-market={g.id}
            title={note(g)}
            onClick={() => void toggle(g)}
            className={`min-h-9 rounded-full border px-3 text-sm font-semibold ${tone(g)}`}
          >
            {g.label}
            {down(g) ? ' · down' : full(g) ? ' · full' : ''}
          </button>
        ))}
      </div>
      {error && <p className="mt-1 text-sm font-semibold text-bad">{error}</p>}
    </section>
  );
}

/** The weekly free parlay: on or off, the stake the house pays, and the fewest legs. */
function FreeParlaySetup({ state, act }: { state: BookState; act: Act }) {
  const live = state.settings.freeParlay;
  const [enabled, setEnabled] = useState(live?.enabled === true);
  const [stake, setStake] = useState(String(live?.stake ?? 25));
  const [minLegs, setMinLegs] = useState(String(live?.minLegs ?? 3));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const save = async (on: boolean) => {
    setBusy(true);
    const reply = await act('freeset', { enabled: on, stake: Number(stake), minLegs: Number(minLegs) });
    setBusy(false);
    if (reply.error) setMessage({ text: reply.error, bad: true });
    else {
      setEnabled(on);
      setMessage({ text: on ? 'The free parlay is on.' : 'The free parlay is off.', bad: false });
    }
  };
  const field = 'mt-1 min-h-11 w-full rounded-lg border border-faint/50 bg-page px-2 text-sm text-ink';
  return (
    <section data-free-setup aria-label="Free parlay" className="space-y-2">
      <h3 className="text-sm font-bold">Free parlay</h3>
      <p className="text-xs text-muted">
        One per person per week, ${stake} paid by the house. A win pays the profit only and a loss costs nothing. Not for sell-back.
      </p>
      <p className="text-sm" data-free-live>
        {enabled ? <strong className="text-in">On: ${live?.stake ?? stake} on {live?.minLegs ?? minLegs}+ legs</strong> : <strong>Off</strong>}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-xs text-muted">
          Free stake
          <select value={stake} onChange={(e) => setStake(e.target.value)} data-free-stake className={field}>
            {[10, 25, 50, 100].map((p) => (
              <option key={p} value={p}>
                ${p}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-xs text-muted">
          Fewest legs
          <select value={minLegs} onChange={(e) => setMinLegs(e.target.value)} data-free-legs className={field}>
            {[2, 3, 4, 5].map((p) => (
              <option key={p} value={p}>
                {p} legs
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="flex gap-2">
        <button type="button" data-free-save disabled={busy} onClick={() => save(true)} className={PRIMARY}>
          {enabled ? 'Save free parlay' : 'Turn free parlay on'}
        </button>
        {enabled && (
          <button
            type="button"
            data-free-off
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
  const futuresAll = state.settings.cashout?.futuresAll === true;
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
            Weekly bets can be sold back for 20% off, 25% once games start.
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
      <div className={row}>
        <p className="min-w-0 text-sm">
          <span className="block font-semibold">Sell back season-long bets</span>
          <span className="block text-xs text-muted">
            Futures, standings and specials, at the model&rsquo;s price less the same margin. Only while a board is open.
          </span>
        </p>
        <button
          type="button"
          aria-pressed={futuresAll}
          data-futures-switch
          onClick={() => void act('cashoutset', { futuresAll: !futuresAll })}
          className="min-h-10 shrink-0 rounded-full border border-line px-4 text-sm font-bold"
        >
          {futuresAll ? 'On' : 'Off'}
        </button>
      </div>
    </section>
  );
}

