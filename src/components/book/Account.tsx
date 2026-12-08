'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Reply } from '../../hooks/useBook';
import {
  describeBet,
  GAME_EXTRA_MARKETS,
  GAME_MARKETS,
  MARKET_TITLES,
  WEEK_MARKETS,
  groupExposure,
  lineKey,
  betFactCsv,
  type AdminPerson,
  type BetFactRow,
  type BoardChanges,
  type BoardLine,
  type BookState,
  type ExposureParlays,
  type ExposurePick,
  type Market,
} from '../../lib/book';
import type { Game } from '../../lib/types';
import type { TeamInfo } from '../../lib/types';
import { Segmented, type TeamLookup } from '../ui';
import { formatDecimal, formatPrice } from '../../lib/odds';
import {
  BET_CLASSES,
  betClass,
  bookBy,
  CLASS_TITLES,
  easternDay,
  personBooks,
  riskLimits,
  type BetClass,
} from '../../lib/bookmaker';
import { bucks, easternTime } from './parts';

export type Act = (action: string, payload?: Record<string, unknown>) => Promise<Reply>;

const FIELD = 'min-h-11 w-full rounded-lg border border-faint/50 bg-page px-3 text-base text-ink';
export const PRIMARY = 'min-h-11 w-full rounded-lg bg-accent px-4 text-sm font-extrabold text-page disabled:opacity-40';

function PinField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="block text-sm font-semibold">
      {label}
      <input
        type="password"
        inputMode="numeric"
        autoComplete="off"
        maxLength={4}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))}
        className={`${FIELD} mt-1 tracking-[0.4em]`}
      />
    </label>
  );
}

/** Pick your name and enter a PIN. The first visit creates the PIN. */
export function SignIn({
  teams,
  claimed,
  act,
  fixedTeam,
  onChangeTeam,
}: {
  teams: readonly TeamInfo[];
  claimed: readonly string[];
  act: Act;
  /** The team already chosen on this device. The form then asks only for the PIN. */
  fixedTeam?: string | null;
  onChangeTeam?: () => void;
}) {
  const [picked, setPicked] = useState('');
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const teamId = fixedTeam ?? picked;
  const chosen = teams.find((t) => t.id === teamId);
  const first = teamId !== '' && !claimed.includes(teamId);
  const ready = teamId !== '' && pin.length === 4 && (!first || again.length === 4) && !busy;

  const submit = async (event: { preventDefault: () => void }) => {
    event.preventDefault();
    if (!ready) return;
    if (first && pin !== again) {
      setError('Those PINs don’t match.');
      return;
    }
    setBusy(true);
    const reply = await act(first ? 'claim' : 'login', { teamId, pin });
    setBusy(false);
    setError(reply.error ?? '');
    if (reply.error) {
      setPin('');
      setAgain('');
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3" aria-label="Sportsbook sign in">
      {fixedTeam && chosen ? (
        <p className="text-sm">
          <span className="block text-muted">Signing in as</span>
          <span className="font-bold">{chosen.manager}</span> <span className="text-muted">· {chosen.name}</span>
          {onChangeTeam && (
            <button type="button" onClick={onChangeTeam} className="ml-2 text-sm font-semibold text-accent underline">
              Not you?
            </button>
          )}
        </p>
      ) : (
        <label className="block text-sm font-semibold">
          Name
          <select
            value={picked}
            onChange={(e) => {
              setPicked(e.target.value);
              setPin('');
              setAgain('');
              setError('');
            }}
            className={`${FIELD} mt-1 font-semibold`}
          >
            <option value="">Choose your name</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.manager} · {t.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {first && (
        <p className="text-sm text-muted">
          First time here: make up a 4-digit PIN. Don’t reuse one from your bank card or phone.
        </p>
      )}
      <PinField label={first ? 'New PIN' : 'PIN'} value={pin} onChange={setPin} />
      {first && <PinField label="Same PIN again" value={again} onChange={setAgain} />}
      {error && (
        <p role="alert" className="text-sm font-semibold text-bad">
          {error}
        </p>
      )}
      <button type="submit" disabled={!ready} className={PRIMARY}>
        {busy ? 'One moment…' : first ? 'Create PIN and sign in' : 'Sign in'}
      </button>
    </form>
  );
}

export function Wallet({
  state,
  teams,
  teamList,
  act,
  signOut,
  open,
  onToggle,
  guest = false,
}: {
  state: BookState;
  teams: TeamLookup;
  teamList: readonly TeamInfo[];
  act: Act;
  signOut: () => void;
  /** Looking without an account: prices only. */
  guest?: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  const me = state.me;
  if (!me) {
    return (
      <div className="rounded-xl bg-card p-3" data-guest={guest ? '' : undefined}>
        <div className="flex items-center justify-between gap-3">
          <p className="min-w-0 text-sm">
            <span className="block font-bold">
              {guest ? 'You’re looking as a guest' : `Everyone starts with ${bucks(state.settings.bankroll)}`}
            </span>
            <span className="text-muted">{guest ? 'League members sign in with their PIN to bet.' : 'Sign in to place bets.'}</span>
          </p>
          <button
            type="button"
            aria-expanded={open}
            onClick={onToggle}
            className="min-h-10 shrink-0 rounded-full bg-accent px-4 text-sm font-extrabold text-page"
          >
            {open ? 'Close' : 'Sign in'}
          </button>
        </div>
        {open && (
          <div className="mt-3 border-t border-line pt-3">
            <SignIn teams={teamList} claimed={state.claimed} act={act} />
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl bg-card p-3" data-wallet>
      <p className="min-w-0">
        <span className="block truncate text-sm text-muted">{teams[me.teamId].name}</span>
        <span className="text-2xl font-extrabold tabular-nums" data-balance>
          {bucks(me.available)}
        </span>{' '}
        <span className="text-sm text-muted">to bet</span>
      </p>
      <button
        type="button"
        onClick={signOut}
        className="min-h-10 shrink-0 rounded-full bg-raised px-4 text-sm font-semibold"
      >
        Sign out
      </button>
    </div>
  );
}

/** The corner of every page: who you are on this device. */
export function HeaderAccount({
  myTeamId,
  teams,
  open,
  onToggle,
}: {
  myTeamId: string | null;
  teams: TeamLookup;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      data-account
      className={`min-h-10 max-w-[10rem] shrink-0 truncate rounded-full px-4 text-sm font-extrabold ${myTeamId ? 'bg-raised text-ink' : 'bg-accent text-page'}`}
    >
      {myTeamId ? teams[myTeamId].manager : 'Pick your team'}
    </button>
  );
}

/** Opens under the header: your team on this device, and the Sportsbook PIN. */
export function AccountPanel({
  state,
  unavailable,
  showBook,
  myTeamId,
  teams,
  teamList,
  onChooseTeam,
  act,
  signOut,
  onSignedIn,
  onOpenBook,
}: {
  state: BookState | null;
  unavailable: boolean;
  showBook: boolean;
  myTeamId: string | null;
  teams: TeamLookup;
  teamList: readonly TeamInfo[];
  onChooseTeam: (id: string) => void;
  act: Act;
  signOut: () => void;
  onSignedIn: (teamId: string) => void;
  onOpenBook: () => void;
}) {
  const me = state?.me;
  const signIn: Act = async (action, payload) => {
    const reply = await act(action, payload);
    if (!reply.error && (action === 'claim' || action === 'login') && typeof payload?.teamId === 'string') {
      onSignedIn(payload.teamId);
    }
    return reply;
  };
  return (
    <div className="space-y-4 rounded-xl bg-card p-3" data-account-panel>
      <label className="block text-sm font-semibold">
        Your team
        <select
          value={myTeamId ?? ''}
          onChange={(e) => e.target.value && onChooseTeam(e.target.value)}
          className={`${FIELD} mt-1 font-semibold`}
        >
          {!myTeamId && <option value="">Choose your team</option>}
          {teamList.map((t) => (
            <option key={t.id} value={t.id}>
              {t.manager} · {t.name}
            </option>
          ))}
        </select>
        <span className="mt-1 block text-xs font-normal text-muted">
          This device remembers it. It sets your My Path page and your Sportsbook name.
        </span>
      </label>
      {showBook && myTeamId && (
        <div className="border-t border-line pt-3">
          <p className="mb-2 text-sm font-bold">Wonk Sportsbook</p>
          {unavailable ? (
            <p className="text-sm text-muted">Betting isn’t set up here.</p>
          ) : !state ? (
            <p className="text-sm text-muted">One moment…</p>
          ) : me && me.teamId === myTeamId ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm">
                <span className="block text-muted">{teams[me.teamId].name}</span>
                <span className="font-bold tabular-nums">{bucks(me.available)}</span> to bet
              </p>
              <div className="flex gap-2">
                <button type="button" onClick={onOpenBook} className="min-h-10 rounded-full bg-accent px-4 text-sm font-extrabold text-page">
                  Open Sportsbook
                </button>
                <button type="button" onClick={signOut} className="min-h-10 rounded-full bg-raised px-4 text-sm font-semibold">
                  Sign out
                </button>
              </div>
            </div>
          ) : (
            <SignIn teams={teamList} claimed={state.claimed} act={signIn} fixedTeam={myTeamId} />
          )}
        </div>
      )}
    </div>
  );
}

/** True when the commissioner still has to put up the next week's lines. */
export function needsLines(state: BookState): boolean {
  const week = state.nextWeek;
  const beforeCutoff = state.nextClosesAt !== null && new Date(state.now) < new Date(state.nextClosesAt);
  const current = state.board !== null && !state.board.stale && state.board.week === week;
  return week !== null && beforeCutoff && !current;
}

/** How long ago, in plain words. */
function ago(iso: string | null, now: number): string {
  if (!iso) return 'Never';
  const minutes = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (minutes < 2) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.round(hours / 24);
  return `${days} ${days === 1 ? 'day' : 'days'} ago`;
}

/** What the book owes if the open bets hit, by line. Totals only, never who bet. */
export function Liabilities({
  teams,
  games,
  act,
  board,
  bought,
  held,
}: {
  teams: TeamLookup;
  games: readonly Game[];
  act: Act;
  board: readonly BoardLine[];
  /** Season-long lines the book is buying back right now. */
  bought: readonly string[];
  /** Lines the commissioner has taken down. */
  held: readonly string[];
}) {
  const [data, setData] = useState<{ picks: ExposurePick[]; parlays: ExposureParlays } | null>(null);
  const [error, setError] = useState('');
  const [all, setAll] = useState(false);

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

  const toggleBuyBack = async (key: string) => {
    const next = bought.includes(key) ? bought.filter((k) => k !== key) : [...bought, key];
    const reply = await act('cashoutset', { futures: next });
    setError(reply.error ?? '');
  };

  if (error) return <p className="text-sm font-semibold text-bad">{error}</p>;
  if (!data) return <p className="text-sm text-muted">Loading…</p>;

  const groups = groupExposure(data.picks);
  const handle = groups.reduce((sum, g) => sum + g.handle, 0) + data.parlays.stake;
  const parlayWorst = -(data.parlays.returns - data.parlays.stake);
  // Games settle on their own, so every line missing at once is the ceiling, not a forecast.
  const ceiling = groups.reduce((sum, g) => sum + g.worst, 0) + parlayWorst;
  const shown = all ? groups : groups.slice(0, 6);
  const name = (id: string) => teams[id]?.name ?? id;
  const who = (id: string) => teams[id]?.manager ?? id;

  if (!groups.length && !data.parlays.bets) {
    return <p className="text-sm text-muted" data-liabilities>No open bets.</p>;
  }
  return (
    <div data-liabilities>
      <p className="text-sm" data-handle-line>
        <b className="tabular-nums" data-handle>{bucks(handle)}</b> riding on open bets. Worst case if every line misses at
        once: <b className="tabular-nums text-bad" data-ceiling>{bucks(ceiling)}</b>.
      </p>
      <p className="mt-0.5 text-xs text-muted">Parlays counted as if every one hits.</p>
      <ul className="mt-2">
        {shown.map((g) => {
          const worst = g.results.reduce((a, b) => (b.net < a.net ? b : a));
          const pick = g.picks.find((p) => p.pick === worst.pick) ?? g.picks[0];
          const text = describeBet(pick, g.week, games, name);
          return (
            <li key={g.key} className="border-t border-line py-2" data-exposure={g.key}>
              <div className="flex items-start justify-between gap-3">
                <p className="min-w-0 text-sm">
                  <span className="block font-bold leading-tight">{text.title}</span>
                  <span className="block text-xs text-muted">{text.detail}</span>
                </p>
                <p className="shrink-0 text-right text-sm tabular-nums">
                  <span className={`block font-bold ${worst.net < 0 ? 'text-bad' : 'text-in'}`}>{bucks(worst.net)}</span>
                  <span className="block text-xs text-muted">{bucks(g.handle)} in</span>
                </p>
              </div>
              {(() => {
                // A game's lines go down together; a season-long pick goes down on its own.
                const poolKeys = board
                  .filter((l) =>
                    g.gameId
                      ? l.market === g.market && l.gameId === g.gameId
                      : l.market === g.market && g.picks.some((p) => p.pick === l.pick),
                  )
                  .map((l) => l.key);
                const down = poolKeys.filter((k) => board.find((l) => l.key === k)?.suspended);
                const manual = poolKeys.some((k) => held.includes(k));
                return (
                  <p className="mt-1 flex flex-wrap items-center gap-2 text-xs" data-risk={g.key}>
                    {down.length > 0 && (
                      <span className="font-bold text-bad" data-risk-down>
                        {manual ? 'Held by you' : 'Down automatically'}
                      </span>
                    )}
                  </p>
                );
              })()}
              <ul className="mt-1 space-y-0.5 text-xs text-muted" data-who>
                {g.picks.flatMap((p) =>
                  p.who.map((w) => (
                    <li key={`${p.pick}-${w.teamId}-${w.at}`} className="flex justify-between gap-2">
                      <span className="min-w-0 truncate">
                        <b className="text-ink">{who(w.teamId)}</b> on {describeBet(p, g.week, games, name).title}
                      </span>
                      <span className="shrink-0 tabular-nums">
                        {bucks(w.stake)} at {formatPrice(w.price)} ({formatDecimal(w.price)})
                      </span>
                    </li>
                  )),
                )}
              </ul>
              {![...GAME_MARKETS, ...GAME_EXTRA_MARKETS, ...WEEK_MARKETS].includes(g.market as never) && (
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {g.picks.map((p) => {
                    const key = lineKey(p.market, p.gameId, p.pick);
                    const on = bought.includes(key);
                    return (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={on}
                        data-buyback={key}
                        onClick={() => void toggleBuyBack(key)}
                        className={`min-h-9 rounded-full border px-3 text-xs font-bold ${
                          on ? 'border-accent bg-accent-soft text-accent' : 'border-line text-muted'
                        }`}
                      >
                        {describeBet(p, g.week, games, name).title}: {on ? 'buying back' : 'not buying back'}
                      </button>
                    );
                  })}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {groups.length > 6 && (
        <button type="button" onClick={() => setAll(!all)} className="min-h-10 text-sm font-semibold text-accent">
          {all ? 'Show fewer' : `Show all ${groups.length}`}
        </button>
      )}
      {data.parlays.who.length > 0 && (
        <p className="mt-1 text-xs text-muted" data-parlay-who>
          Parlays: {data.parlays.who.map((w) => `${who(w.teamId)} ${bucks(w.stake)} (${w.legs} legs)`).join(', ')}
        </p>
      )}
    </div>
  );
}

const RESULT_WORDS: Record<BetFactRow['result'], string> = {
  open: 'Open',
  won: 'Won',
  lost: 'Lost',
  void: 'Refunded',
  cashed: 'Sold back',
};

/** A bet's title and detail in team names, never ids. */
function betWords(r: BetFactRow, games: readonly Game[], name: (id: string) => string): { title: string; detail: string } {
  if (r.is_parlay) return { title: `${r.legs ?? 0}-leg parlay`, detail: `Week ${r.week}` };
  const text = describeBet(
    { market: r.market as Market, gameId: r.game_id, pick: r.pick, line: r.line },
    r.week,
    games,
    name,
  );
  return { title: text.title, detail: text.detail.replace(/ · $/, '') };
}

type BetTypeFilter = '' | BetClass;
type BetSort = 'new' | 'stake' | 'win';
type BetView = 'list' | 'market' | 'person' | 'day' | 'week';
const SEEN_KEY = 'wonk-bets-seen';
const dayWords = (day: string): string =>
  new Date(`${day}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', weekday: 'short' });
const signedBucks = (n: number): string => `${n < 0 ? '−' : n > 0 ? '+' : ''}${bucks(Math.abs(n))}`;
const SELECT = 'min-h-10 min-w-0 flex-1 rounded-lg border border-faint/50 bg-page px-2 text-sm text-ink';

/** Every bet, newest first, as cards that read on a phone. Filter by person, status, week, day or kind; download for a spreadsheet. */
export function BetFact({ act, teams, games }: { act: Act; teams: TeamLookup; games: readonly Game[] }) {
  const [rows, setRows] = useState<BetFactRow[] | null>(null);
  const [error, setError] = useState('');
  const [all, setAll] = useState(false);
  const [status, setStatus] = useState<'all' | 'open' | 'settled'>('all');
  const [person, setPerson] = useState('');
  const [week, setWeek] = useState('');
  const [day, setDay] = useState('');
  const [type, setType] = useState<BetTypeFilter>('');
  const [sort, setSort] = useState<BetSort>('new');
  const [view, setView] = useState<BetView>('list');
  // When the commissioner last looked, so bets that came in since can be picked out.
  const [seen] = useState(() => {
    try {
      return window.localStorage.getItem(SEEN_KEY) ?? '';
    } catch {
      return '';
    }
  });

  const load = useCallback(async () => {
    const reply = await act('betfact');
    if (reply.error) setError(reply.error);
    else {
      setError('');
      setRows(reply.bets ?? []);
    }
  }, [act]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(timer);
  }, [load]);

  // Remember the newest bet seen, once the list is on screen.
  useEffect(() => {
    if (!rows?.length) return;
    const newest = rows.reduce((a, r) => (r.placed_at > a ? r.placed_at : a), '');
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(SEEN_KEY, newest);
      } catch {
        /* storage is a convenience only */
      }
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [rows]);

  const name = (id: string) => teams[id]?.name ?? id;
  const bettors = useMemo(
    () => [...new Map((rows ?? []).map((r) => [r.team_id, r.manager])).entries()].sort((a, b) => a[1].localeCompare(b[1])),
    [rows],
  );
  const weeks = useMemo(() => [...new Set((rows ?? []).map((r) => r.week))].sort((a, b) => b - a), [rows]);
  const days = useMemo(() => [...new Set((rows ?? []).map((r) => easternDay(r.placed_at)))].sort().reverse(), [rows]);
  const today = easternDay(new Date().toISOString());
  const newCount = seen ? (rows ?? []).filter((r) => r.placed_at > seen).length : 0;

  const matching = useMemo(() => {
    const list = (rows ?? []).filter(
      (r) =>
        (!person || r.team_id === person) &&
        (status === 'all' || (status === 'open' ? r.result === 'open' : r.result !== 'open')) &&
        (!week || r.week === Number(week)) &&
        (!type || betClass(r.market) === type) &&
        (!day || (day === 'new' ? r.placed_at > seen : easternDay(r.placed_at) === day)),
    );
    if (sort === 'stake') return [...list].sort((a, b) => b.stake - a.stake || b.placed_at.localeCompare(a.placed_at));
    if (sort === 'win') return [...list].sort((a, b) => b.to_win - a.to_win || b.placed_at.localeCompare(a.placed_at));
    return list;
  }, [rows, person, status, week, type, day, sort, seen]);
  const books = useMemo(() => bookBy(matching, () => 'all')[0], [matching]);
  const grouped = useMemo(() => {
    if (view === 'list') return [];
    const keyOf: Record<Exclude<BetView, 'list'>, (r: BetFactRow) => string> = {
      market: (r) => (r.is_parlay ? 'Parlays' : MARKET_TITLES[r.market as Market] ?? r.market),
      person: (r) => r.manager,
      day: (r) => easternDay(r.placed_at),
      week: (r) => `Week ${String(r.week).padStart(2, '0')}`,
    };
    const out = bookBy(matching, keyOf[view]);
    return view === 'day' || view === 'week'
      ? out.sort((a, b) => b.key.localeCompare(a.key))
      : out.sort((a, b) => b.handle - a.handle);
  }, [matching, view]);

  if (error) return <p className="text-sm font-semibold text-bad">{error}</p>;
  if (!rows) return <p className="text-sm text-muted">Loading…</p>;

  const download = () => {
    const url = URL.createObjectURL(new Blob([betFactCsv(rows)], { type: 'text/csv' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `wonk-bets-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };
  const shown = all ? matching : matching.slice(0, 20);
  const filtered = Boolean(person || week || day || type || status !== 'all');
  const clear = () => {
    setPerson('');
    setWeek('');
    setDay('');
    setType('');
    setStatus('all');
  };

  return (
    <div className="space-y-2" data-betfact>
      <Segmented
        label="Which bets"
        value={status}
        onChange={setStatus}
        compact
        options={[
          { value: 'all', label: 'All' },
          { value: 'open', label: 'Open' },
          { value: 'settled', label: 'Settled' },
        ]}
      />
      <div className="flex items-center gap-2">
        <select aria-label="Week placed" data-filter-week value={week} onChange={(e) => setWeek(e.target.value)} className={SELECT}>
          <option value="">Any week</option>
          {weeks.map((w) => (
            <option key={w} value={w}>
              Week {w}
            </option>
          ))}
        </select>
        <select aria-label="Day placed" data-filter-day value={day} onChange={(e) => setDay(e.target.value)} className={SELECT}>
          <option value="">Any day</option>
          {newCount > 0 && <option value="new">New since last visit ({newCount})</option>}
          {days.map((d) => (
            <option key={d} value={d}>
              {d === today ? 'Today' : dayWords(d)}
            </option>
          ))}
        </select>
      </div>
      <div className="flex items-center gap-2">
        <select aria-label="Kind of bet" data-filter-type value={type} onChange={(e) => setType(e.target.value as BetTypeFilter)} className={SELECT}>
          <option value="">Every kind</option>
          {BET_CLASSES.map((c) => (
            <option key={c} value={c}>
              {CLASS_TITLES[c]}
            </option>
          ))}
        </select>
        <select aria-label="Person" data-filter-person value={person} onChange={(e) => setPerson(e.target.value)} className={SELECT}>
          <option value="">Everyone</option>
          {bettors.map(([id, manager]) => (
            <option key={id} value={id}>
              {manager}
            </option>
          ))}
        </select>
      </div>
      <div className="flex items-center gap-2">
        <select aria-label="Sort" data-sort value={sort} onChange={(e) => setSort(e.target.value as BetSort)} className={SELECT}>
          <option value="new">Newest first</option>
          <option value="stake">Biggest stake</option>
          <option value="win">Biggest to win</option>
        </select>
        <select aria-label="Show as" data-view value={view} onChange={(e) => setView(e.target.value as BetView)} className={SELECT}>
          <option value="list">Each bet</option>
          <option value="market">By market</option>
          <option value="person">By person</option>
          <option value="day">By day</option>
          <option value="week">By week</option>
        </select>
        <button
          type="button"
          onClick={download}
          disabled={!rows.length}
          className="min-h-10 shrink-0 rounded-lg bg-raised px-3 text-sm font-bold disabled:opacity-40"
        >
          CSV
        </button>
      </div>
      <p className="flex flex-wrap items-center justify-between gap-x-3 text-sm text-muted" data-betfact-summary>
        <span>
          {matching.length} {matching.length === 1 ? 'bet' : 'bets'} · {bucks(books?.handle ?? 0)} in
          {books && books.open > 0 ? ` · ${bucks(books.openToWin)} to win on ${bucks(books.open)} open` : ''}
        </span>
        {books && books.settled > 0 && (
          <span className={`font-bold ${books.profit >= 0 ? 'text-in' : 'text-bad'}`} data-betfact-book>
            Book {signedBucks(books.profit)} on {bucks(books.settled)} decided
            {books.hold !== null ? ` (${(books.hold * 100).toFixed(0)}%)` : ''}
          </span>
        )}
        {filtered && (
          <button type="button" onClick={clear} data-filter-clear className="min-h-8 font-semibold text-accent">
            Clear filters
          </button>
        )}
      </p>
      {!matching.length && <p className="text-sm text-muted">No bets match.</p>}
      {view !== 'list' && grouped.length > 0 && (
        <table className="w-full text-sm tabular-nums" data-betfact-table>
          <thead>
            <tr className="text-left text-xs text-muted">
              <th className="pb-1 font-medium">{view === 'market' ? 'Market' : view === 'person' ? 'Person' : view === 'day' ? 'Day' : 'Week'}</th>
              <th className="pb-1 text-right font-medium">Bets</th>
              <th className="pb-1 text-right font-medium">In</th>
              <th className="pb-1 text-right font-medium">Open</th>
              <th className="pb-1 text-right font-medium">Book</th>
            </tr>
          </thead>
          <tbody>
            {grouped.map((g) => (
              <tr key={g.key} className="border-t border-line" data-group={g.key}>
                <td className="py-1.5 pr-2 font-semibold">
                  {view === 'day' ? (g.key === today ? 'Today' : dayWords(g.key)) : g.key.replace(/^Week 0/, 'Week ')}
                </td>
                <td className="py-1.5 text-right">{g.bets}</td>
                <td className="py-1.5 text-right">{bucks(g.handle)}</td>
                <td className="py-1.5 text-right text-muted">{g.open ? bucks(g.open) : '–'}</td>
                <td className={`py-1.5 text-right font-bold ${g.settled === 0 ? 'text-muted' : g.profit >= 0 ? 'text-in' : 'text-bad'}`}>
                  {g.settled === 0 ? '–' : signedBucks(g.profit)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {view === 'list' && (
        <ul>
          {shown.map((r) => {
            const text = betWords(r, games, name);
            const fresh = seen !== '' && r.placed_at > seen;
            return (
              <li key={r.bet_id} className="border-t border-line py-2" data-bet-row={r.bet_id} data-new={fresh ? '' : undefined}>
                <div className="flex items-start justify-between gap-3">
                  <p className="min-w-0 text-sm">
                    <span className="block font-bold leading-tight">
                      {text.title}
                      {fresh && <span className="ml-2 rounded bg-accent px-1.5 py-0.5 text-[11px] font-extrabold text-page">New</span>}
                    </span>
                    <span className="block text-xs text-muted">{text.detail}</span>
                  </p>
                  <p className="shrink-0 text-right text-sm tabular-nums">
                    <span className="block font-bold">{bucks(r.stake)}</span>
                    <span className="block text-xs text-muted">at {formatPrice(r.price)}</span>
                  </p>
                </div>
                <p className="mt-0.5 flex items-center justify-between gap-3 text-xs text-muted">
                  <span className="min-w-0 truncate">
                    <b className="text-ink">{r.manager}</b> · {easternTime(r.placed_at)}
                  </span>
                  <span
                    className={`shrink-0 font-bold ${r.net === null ? '' : r.net > 0 ? 'text-in' : r.net < 0 ? 'text-bad' : ''}`}
                  >
                    {r.result === 'open'
                      ? `Open · to win ${bucks(r.to_win)}`
                      : `${RESULT_WORDS[r.result]}${r.net === null ? '' : ` · ${bucks(r.net)}`}`}
                  </span>
                </p>
              </li>
            );
          })}
        </ul>
      )}
      {view === 'list' && matching.length > 20 && (
        <button type="button" onClick={() => setAll(!all)} className="min-h-10 text-sm font-semibold text-accent">
          {all ? 'Show fewer' : `Show all ${matching.length}`}
        </button>
      )}
    </div>
  );
}

/** Who has made a PIN, who has been here lately, and a way to free a name. */
const signed = (n: number): string => `${n < 0 ? '−' : n > 0 ? '+' : ''}${bucks(Math.abs(n))}`;

export function People({
  teams,
  act,
  me,
  state,
}: {
  teams: TeamLookup;
  act: Act;
  me: string;
  state: BookState;
}) {
  const [people, setPeople] = useState<AdminPerson[] | null>(null);
  const [exposure, setExposure] = useState<{ picks: ExposurePick[]; parlays: ExposureParlays } | null>(null);
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState('');
  const [note, setNote] = useState('');
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    const [reply, open] = await Promise.all([act('admin'), act('exposure')]);
    setNow(Date.now());
    if (reply.error) setError(reply.error);
    else {
      setError('');
      setPeople(reply.people ?? []);
      if (!open.error) {
        setExposure({ picks: open.lines ?? [], parlays: open.parlays ?? { bets: 0, stake: 0, returns: 0, who: [] } });
      }
    }
  }, [act]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const reset = async (teamId: string) => {
    const reply = await act('reset', { teamId });
    setConfirming('');
    setNote(reply.error ?? `${teams[teamId].manager} can make a new PIN.`);
    await load();
  };

  const book = useMemo(
    () => (exposure ? personBooks(exposure.picks, exposure.parlays, state.board?.lines ?? [], riskLimits(state.settings)) : {}),
    [exposure, state.board, state.settings],
  );

  if (error) return <p className="text-sm font-semibold text-bad">{error}</p>;
  if (!people) return <p className="text-sm text-muted">Loading…</p>;

  const day = 24 * 60 * 60 * 1000;
  const claimed = people.filter((p) => p.claimed);
  const lately = claimed.filter((p) => p.lastSeenAt && now - new Date(p.lastSeenAt).getTime() < day).length;
  const rows = [...people].sort(
    (a, b) =>
      Number(b.claimed) - Number(a.claimed) ||
      (b.lastSeenAt ?? '').localeCompare(a.lastSeenAt ?? '') ||
      a.teamId.localeCompare(b.teamId),
  );

  return (
    <div>
      <p className="text-sm text-muted">
        {claimed.length} of {people.length} have a PIN. {lately} here in the last day.
      </p>
      <ul className="mt-2">
        {rows.map((p) => (
          <li key={p.teamId} className="border-t border-line py-2" data-person={p.teamId}>
            <div className="flex items-center justify-between gap-3">
              <p className="min-w-0 text-sm">
                <span className="block truncate font-bold">{teams[p.teamId].manager}</span>
                <span className="block truncate text-xs text-muted">{teams[p.teamId].name}</span>
              </p>
              {p.claimed && p.teamId !== me && (
                <button
                  type="button"
                  onClick={confirming === p.teamId ? () => void reset(p.teamId) : () => setConfirming(p.teamId)}
                  className="min-h-10 shrink-0 rounded-lg bg-bad-soft px-3 text-sm font-bold text-bad"
                >
                  {confirming === p.teamId ? 'Tap again to reset' : 'Reset PIN'}
                </button>
              )}
            </div>
            <p className="mt-1 text-xs text-muted">
              {p.claimed ? (
                <>
                  <span title={p.lastSeenAt ? easternTime(p.lastSeenAt) : undefined}>
                    Last here {ago(p.lastSeenAt, now)}
                  </span>
                  {' · '}
                  <span title={p.lastLoginAt ? easternTime(p.lastLoginAt) : undefined}>
                    signed in {ago(p.lastLoginAt, now)}
                  </span>
                  {' · '}
                  {p.logins} {p.logins === 1 ? 'sign-in' : 'sign-ins'}
                  {' · '}
                  <span data-person-bets>
                    {p.open} open · {p.bets} total {p.bets === 1 ? 'bet' : 'bets'}
                  </span>
                  {p.locked && <strong className="text-bad"> · Locked</strong>}
                </>
              ) : (
                'No PIN yet'
              )}
            </p>
            {book[p.teamId] && (
              <p className="mt-0.5 text-xs tabular-nums text-muted" data-person-book>
                At risk {bucks(book[p.teamId].stake)} · Book EV{' '}
                <b className={book[p.teamId].expected < 0 ? 'text-bad' : 'text-in'}>{signed(book[p.teamId].expected)}</b> · Best{' '}
                <b className="text-in">{signed(book[p.teamId].stake)}</b> · Worst{' '}
                <b className="text-bad">{signed(book[p.teamId].worst)}</b>
              </p>
            )}
          </li>
        ))}
      </ul>
      {note && (
        <p role="status" className="mt-2 text-sm font-semibold text-in">
          {note}
        </p>
      )}
    </div>
  );
}

/** The commissioner's menu: put up new prices, see who has been here, free a name. */
/** The lines a re-post would change, as plain text to read or copy into an announcement. */
export function WhatMoved({ changes }: { changes: BoardChanges }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(changes.text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="space-y-2" data-what-moved>
      {changes.count > 0 && (
        <div className="flex justify-end">
          <button type="button" onClick={copy} className="min-h-10 rounded-full border border-line px-4 text-sm font-bold">
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      )}
      {changes.count === 0 ? (
        <p className="text-sm text-muted">Nothing would move. Today’s prices match what bettors see now.</p>
      ) : (
        <>
          <pre
            tabIndex={0}
            className="max-h-72 overflow-auto whitespace-pre-wrap rounded-xl bg-card p-3 text-sm leading-relaxed"
            data-what-moved-text
          >
            {changes.text}
          </pre>
          <p className="text-xs text-muted">Compared with the lines up now. Re-posting also resets prices the betting moved.</p>
        </>
      )}
    </div>
  );
}
