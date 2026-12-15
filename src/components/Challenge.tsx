'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Reply } from '../hooks/useBook';
import { SLOTS, type BracketId, type Slot } from '../lib/bracketShape';
import {
  BRACKET_POINTS,
  CHALLENGE_BRACKETS,
  SLOT_POINTS,
  cleanPicks,
  isComplete,
  officialWinners,
  participants,
  scoreEntry,
  slotId,
  standings,
  titleGameTotal,
  type ChallengePicks,
  type ChallengeState,
  type PickStatus,
} from '../lib/challenge';
import type { Game } from '../lib/types';
import { easternTime } from './book/parts';
import { Heading, Section, type TeamLookup } from './ui';

const REFRESH_MS = 30_000;

const BRACKET_NAME: Record<BracketId, string> = { playoff: 'Playoffs', consolation: 'Consolation' };

const GAME_TITLE: Record<BracketId, Record<Slot, string>> = {
  playoff: {
    q1: 'Quarterfinal',
    q2: 'Quarterfinal',
    s1: 'Semifinal',
    s2: 'Semifinal',
    fifth: '5th place game',
    final: 'Championship',
    third: '3rd place game',
  },
  consolation: {
    q1: 'Round 1',
    q2: 'Round 1',
    s1: 'Semifinal',
    s2: 'Semifinal',
    fifth: '11th place game',
    final: 'Consolation final',
    third: '9th place game',
  },
};

/** Which games sit together on the page. */
const ROUNDS: ReadonlyArray<{ title: string; slots: readonly Slot[] }> = [
  { title: 'Week 15', slots: ['q1', 'q2'] },
  { title: 'Week 16', slots: ['s1', 's2', 'fifth'] },
  { title: 'Week 17', slots: ['final', 'third'] },
];

const MARK: Record<PickStatus, { symbol: string; className: string; label: string }> = {
  right: { symbol: '✓', className: 'text-in', label: 'Right' },
  wrong: { symbol: '✗', className: 'text-bad', label: 'Wrong' },
  alive: { symbol: '•', className: 'text-muted', label: 'Still possible' },
  dead: { symbol: '–', className: 'text-faint', label: 'Out' },
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function Challenge({
  ask,
  games,
  teams,
  myTeamId,
  signedIn,
  onSignIn,
}: {
  ask: (action: string, payload?: Record<string, unknown>) => Promise<Reply>;
  games: readonly Game[];
  teams: TeamLookup;
  myTeamId: string | null;
  /** The team signed in to the sportsbook, so the page reloads right after signing in or out. */
  signedIn: string | null;
  onSignIn: () => void;
}) {
  const [state, setState] = useState<ChallengeState | null>(null);
  const [missing, setMissing] = useState(false);
  const load = useCallback(async () => {
    const reply = await ask('challenge');
    if (reply.unavailable || reply.error || !reply.challenge) setMissing(true);
    else {
      setMissing(false);
      setState(reply.challenge);
    }
  }, [ask]);

  useEffect(() => {
    void load();
    const tick = () => {
      if (document.visibilityState === 'visible') void load();
    };
    const timer = window.setInterval(tick, REFRESH_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [load, signedIn]);

  if (missing && !state) return null;
  if (!state) return null;
  const { seeds } = state;
  if (!seeds.playoff || !seeds.consolation) return null;

  return (
    <Section className="mb-8">
      <Heading
        title="Wonk Bracket challenge"
        hint={
          state.locked
            ? 'Picks are locked.'
            : `Pick every game in both brackets by ${easternTime(state.closesAt)}.`
        }
      />
      <Rules />
      {!state.locked && <Entrants state={state} teams={teams} />}
      {state.locked ? (
        <Standings
          state={state}
          games={games}
          teams={teams}
          myTeamId={state.me?.teamId ?? myTeamId}
          seeds={{ playoff: seeds.playoff, consolation: seeds.consolation }}
        />
      ) : state.me ? (
        <Builder
          key={state.me.teamId}
          state={state}
          seeds={{ playoff: seeds.playoff, consolation: seeds.consolation }}
          teams={teams}
          ask={ask}
          reload={load}
        />
      ) : (
        <SignedOut state={state} teams={teams} onSignIn={onSignIn} />
      )}
    </Section>
  );
}

function Rules() {
  return (
    <div className="mb-4">
      <p className="text-sm">
        Wonk Bracket prize: the winner gets the first pick of Round 13 in the 2027 draft.{' '}
        <span className="text-muted">The Wonk Book has its own prize, a pick of Week 1 opponent.</span>
      </p>
      <details className="mt-2">
        <summary className="min-h-9 cursor-pointer py-1.5 text-sm font-semibold text-muted">How it works</summary>
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
          <li>
            Pick the winner of all 14 games, 7 in each bracket. The best score wins; you can get {BRACKET_POINTS * 2}{' '}
            points.
          </li>
          <li>
            Points per game: first round and 5th or 11th place {SLOT_POINTS.q1}, semifinals and 3rd or 9th place{' '}
            {SLOT_POINTS.s1}, the finals {SLOT_POINTS.final}.
          </li>
          <li>A tie is settled by the closest guess at the championship game’s combined score.</li>
        </ul>
      </details>
    </div>
  );
}

function SignedOut({
  state,
  teams,
  onSignIn,
}: {
  state: ChallengeState;
  teams: TeamLookup;
  onSignIn: () => void;
}) {
  return (
    <div>
      <p className="mb-3 text-sm">
        Sign in with your Wonk Book name and PIN to make your picks. It’s free; no bucks are involved.
      </p>
      <button
        type="button"
        onClick={onSignIn}
        className="min-h-10 rounded-full bg-accent px-5 text-sm font-bold text-page"
      >
        Sign in to enter
      </button>
    </div>
  );
}

function Entrants({ state, teams }: { state: ChallengeState; teams: TeamLookup }) {
  const all = Object.values(teams);
  const isIn = (id: string) => state.entered.includes(id);
  const ordered = [...all.filter((t) => isIn(t.id)), ...all.filter((t) => !isIn(t.id))];
  return (
    <div className="mb-5">
      <p className="mb-2 text-sm font-semibold">
        {state.entered.length} of {all.length} have entered
      </p>
      <ul className="flex flex-wrap gap-1.5">
        {ordered.map((t) => (
          <li
            key={t.id}
            className={`rounded-full px-2.5 py-1 text-xs font-semibold ${isIn(t.id) ? 'bg-in-soft text-in' : 'bg-raised text-muted'}`}
          >
            {isIn(t.id) ? '✓ ' : ''}
            {t.name}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Builder({
  state,
  seeds,
  teams,
  ask,
  reload,
}: {
  state: ChallengeState;
  seeds: Record<BracketId, string[]>;
  teams: TeamLookup;
  ask: (action: string, payload?: Record<string, unknown>) => Promise<Reply>;
  reload: () => Promise<void>;
}) {
  const saved = state.me?.picks ?? {};
  const savedGuess = state.me?.tiebreak;
  const [picks, setPicks] = useState<ChallengePicks>(saved);
  const [guess, setGuess] = useState(savedGuess === null || savedGuess === undefined ? '' : String(savedGuess));
  const [bracket, setBracket] = useState<BracketId>('playoff');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState<{ text: string; good: boolean } | null>(null);
  // The saved picks arrive after the first render. Take them once, then leave the person's edits alone.
  const taken = useRef(state.me?.picks !== null);
  useEffect(() => {
    if (taken.current || !state.me?.picks) return;
    taken.current = true;
    setPicks(state.me.picks);
    setGuess(state.me.tiebreak === null ? '' : String(state.me.tiebreak));
  }, [state.me]);

  const picked = CHALLENGE_BRACKETS.reduce(
    (n, b) => n + SLOTS.filter((slot) => cleanPicks(b, seeds[b], picks)[slotId(b, slot)] !== undefined).length,
    0,
  );
  const complete = isComplete(seeds, picks);
  const guessOk = /^\d{1,3}$/.test(guess.trim());
  const dirty =
    JSON.stringify(Object.entries(picks).sort()) !== JSON.stringify(Object.entries(saved).sort()) ||
    guess.trim() !== (savedGuess === null || savedGuess === undefined ? '' : String(savedGuess));

  const choose = (b: BracketId, slot: Slot, teamId: string) => {
    setMessage(null);
    setPicks((prev) => {
      const id = slotId(b, slot);
      const inBracket = (key: string) => key.startsWith(`${b}-`);
      const mine: ChallengePicks = Object.fromEntries(Object.entries(prev).filter(([key]) => inBracket(key)));
      const others = Object.fromEntries(Object.entries(prev).filter(([key]) => !inBracket(key)));
      if (mine[id] === teamId) delete mine[id];
      else mine[id] = teamId;
      // Changing a winner clears any later pick that no longer fits.
      return { ...others, ...cleanPicks(b, seeds[b], mine) };
    });
  };

  const save = async () => {
    setBusy(true);
    setMessage(null);
    const reply = await ask('challengesave', { picks, tiebreak: guess.trim() });
    setBusy(false);
    if (reply.error) setMessage({ text: reply.error, good: false });
    else {
      setMessage({ text: 'Saved. You can change your picks until they lock.', good: true });
      setEditing(false);
      await reload();
    }
  };

  const savedComplete = isComplete(seeds, saved) && savedGuess !== null && savedGuess !== undefined;
  if (savedComplete && !editing && !dirty) {
    const name = (id: string | undefined) => (id ? (teams[id]?.name ?? id) : '–');
    return (
      <div className="rounded-xl bg-card p-4 ring-1 ring-line">
        <p className="text-base font-bold">Your picks are in</p>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted">Champion</dt>
          <dd className="font-semibold">{name(saved['playoff-final'])}</dd>
          <dt className="text-muted">Consolation winner</dt>
          <dd className="font-semibold">{name(saved['consolation-final'])}</dd>
          <dt className="text-muted">Tie-breaker</dt>
          <dd className="font-semibold tabular-nums">{savedGuess}</dd>
        </dl>
        {message && <p className={`mt-3 text-sm ${message.good ? 'text-in' : 'text-bad'}`}>{message.text}</p>}
        <p className="mt-2 text-xs text-muted">Picks stay private until {easternTime(state.closesAt)}.</p>
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="mt-3 min-h-10 rounded-full bg-raised px-5 text-sm font-semibold"
        >
          Edit my picks
        </button>
      </div>
    );
  }

  return (
    <div>
      <div role="group" aria-label="Bracket" className="mb-4 flex border-b border-line">
        {CHALLENGE_BRACKETS.map((b) => {
          const n = SLOTS.filter((slot) => cleanPicks(b, seeds[b], picks)[slotId(b, slot)] !== undefined).length;
          return (
            <button
              key={b}
              type="button"
              aria-pressed={b === bracket}
              onClick={() => setBracket(b)}
              className={`-mb-px min-h-10 flex-1 border-b-2 px-3 text-sm font-semibold ${
                b === bracket ? 'border-accent text-ink' : 'border-transparent text-muted hover:text-ink'
              }`}
            >
              {BRACKET_NAME[b]} <span className="text-xs text-muted">{n}/7</span>
            </button>
          );
        })}
      </div>

      <BracketPicker bracket={bracket} seeds={seeds[bracket]} picks={picks} teams={teams} onChoose={choose} />

      <div className="mt-6 max-w-sm">
        <label className="block text-sm font-semibold" htmlFor="challenge-guess">
          Tie-breaker: combined score of the playoff championship game
        </label>
        <input
          id="challenge-guess"
          inputMode="numeric"
          pattern="[0-9]*"
          value={guess}
          onChange={(e) => {
            setMessage(null);
            setGuess(e.target.value.replace(/\D/g, '').slice(0, 3));
          }}
          placeholder="e.g. 260"
          className="mt-1 h-11 w-32 rounded-lg bg-raised px-3 text-base tabular-nums"
        />
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={busy || !complete || !guessOk || !dirty}
          className="min-h-11 rounded-full bg-accent px-6 text-sm font-bold text-page disabled:opacity-40"
        >
          {busy ? 'Saving…' : dirty || Object.keys(saved).length === 0 ? 'Save my picks' : 'Saved'}
        </button>
        <span className="text-sm text-muted">
          {complete ? (guessOk ? (dirty ? 'Ready to save.' : '') : 'Add your tie-breaker guess.') : `${picked} of 14 picked.`}
        </span>
      </div>
      {message && <p className={`mt-3 text-sm ${message.good ? 'text-in' : 'text-bad'}`}>{message.text}</p>}
    </div>
  );
}

function BracketPicker({
  bracket,
  seeds,
  picks,
  teams,
  onChoose,
}: {
  bracket: BracketId;
  seeds: readonly string[];
  picks: ChallengePicks;
  teams: TeamLookup;
  onChoose: (bracket: BracketId, slot: Slot, teamId: string) => void;
}) {
  const offset = bracket === 'playoff' ? 0 : 6;
  const who = participants(bracket, seeds, cleanPicks(bracket, seeds, picks));
  const clean = cleanPicks(bracket, seeds, picks);
  const placeholder = (slot: Slot, side: 0 | 1) => {
    const first = `${4 + offset}/${5 + offset}`;
    const second = `${3 + offset}/${6 + offset}`;
    if (slot === 's1') return `Winner of ${first}`;
    if (slot === 's2') return `Winner of ${second}`;
    if (slot === 'fifth') return `Loser of ${side === 0 ? first : second}`;
    if (slot === 'final') return `Winner of semifinal ${side + 1}`;
    return `Loser of semifinal ${side + 1}`;
  };
  return (
    <div className="space-y-5">
      {ROUNDS.map((round) => (
        <div key={round.title}>
          <p className="mb-2 text-xs font-semibold text-muted">{round.title}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {round.slots.map((slot) => (
              <div key={slot} className="overflow-hidden rounded-xl bg-card ring-1 ring-line">
                <p className="px-3 pt-2 text-xs text-muted">
                  {GAME_TITLE[bracket][slot]} · {plural(SLOT_POINTS[slot], 'point')}
                </p>
                {([0, 1] as const).map((side) => {
                  const id = who[slot][side];
                  const chosen = id !== null && clean[slotId(bracket, slot)] === id;
                  if (id === null) {
                    return (
                      <div key={side} className="flex h-[38px] items-center px-3 text-sm text-muted">
                        {placeholder(slot, side)}
                      </div>
                    );
                  }
                  const seedIndex = seeds.indexOf(id);
                  return (
                    <button
                      key={side}
                      type="button"
                      aria-pressed={chosen}
                      onClick={() => onChoose(bracket, slot, id)}
                      className={`flex h-[38px] w-full items-center gap-2 rounded-lg px-3 text-left text-sm ${
                        chosen ? 'bg-accent-soft ring-2 ring-inset ring-accent' : 'hover:bg-raised'
                      }`}
                    >
                      <span className={`w-4 shrink-0 text-right text-xs tabular-nums ${chosen ? 'text-accent' : 'text-muted'}`}>
                        {seedIndex + 1 + offset}
                      </span>
                      <span className={`min-w-0 flex-1 truncate text-[13px] ${chosen ? 'font-bold' : 'font-medium'}`}>
                        {teams[id]?.name ?? id}
                      </span>
                      {chosen && <span className="shrink-0 text-xs font-bold text-accent">✓</span>}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function Standings({
  state,
  games,
  teams,
  myTeamId,
  seeds,
}: {
  state: ChallengeState;
  games: readonly Game[];
  teams: TeamLookup;
  myTeamId: string | null;
  seeds: Record<BracketId, string[]>;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const official = useMemo(() => officialWinners(games), [games]);
  const total = titleGameTotal(games);
  const rows = useMemo(
    () => standings(state.entries.map((e) => scoreEntry(e, seeds, official)), total),
    [state.entries, seeds, official, total],
  );
  const noShows = Object.values(teams).filter((t) => !state.entries.some((e) => e.teamId === t.id));
  const name = (id: string | undefined) => (id ? (teams[id]?.name ?? id) : '—');

  if (rows.length === 0) return <p className="text-sm text-muted">Nobody entered.</p>;
  return (
    <div>
      <ol className="divide-y divide-line rounded-xl bg-card ring-1 ring-line">
        {rows.map((row) => {
          const entry = state.entries.find((e) => e.teamId === row.teamId)!;
          const isOpen = open === row.teamId;
          return (
            <li key={row.teamId}>
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setOpen(isOpen ? null : row.teamId)}
                className="flex w-full items-center gap-3 px-3 py-2.5 text-left"
              >
                <span className="w-5 shrink-0 text-right text-sm font-bold tabular-nums text-muted">{row.place}</span>
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-sm ${row.teamId === myTeamId ? 'font-bold' : 'font-semibold'}`}>
                    {name(row.teamId)}
                  </span>
                  <span className="block truncate text-xs text-muted">
                    Champion: {name(entry.picks['playoff-final'])} · Consolation: {name(entry.picks['consolation-final'])}
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block text-sm font-bold tabular-nums">{row.points} pts</span>
                  <span className="block text-xs tabular-nums text-muted">
                    {row.points === row.max ? 'no more to win' : `up to ${row.max}`}
                  </span>
                </span>
              </button>
              {isOpen && (
                <div className="space-y-4 px-3 pb-4">
                  {CHALLENGE_BRACKETS.map((b) => (
                    <div key={b}>
                      <p className="mb-1 text-xs font-semibold text-muted">{BRACKET_NAME[b]}</p>
                      <ul className="space-y-1">
                        {SLOTS.map((slot) => {
                          const id = slotId(b, slot);
                          const mark = MARK[row.status[id]];
                          return (
                            <li key={slot} className="flex items-center gap-2 text-sm">
                              <span className={`w-4 shrink-0 text-center font-bold ${mark.className}`} title={mark.label}>
                                {mark.symbol}
                              </span>
                              <span className="w-32 shrink-0 text-xs text-muted">{GAME_TITLE[b][slot]}</span>
                              <span className={`min-w-0 flex-1 truncate ${row.status[id] === 'dead' || row.status[id] === 'wrong' ? 'text-faint line-through' : ''}`}>
                                {name(entry.picks[id])}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))}
                  <p className="text-xs text-muted">
                    Tie-breaker guess: {entry.tiebreak}
                    {row.miss !== null ? ` (off by ${row.miss})` : ''}
                  </p>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {total !== null && <p className="mt-2 text-xs text-muted">Championship game total: {total}.</p>}
      {noShows.length > 0 && (
        <p className="mt-2 text-xs text-muted">Didn’t enter: {noShows.map((t) => t.name).join(', ')}.</p>
      )}
    </div>
  );
}
