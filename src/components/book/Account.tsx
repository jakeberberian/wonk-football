'use client';

import { useCallback, useEffect, useState } from 'react';
import type { Reply } from '../../hooks/useBook';
import {
  describeBet,
  GAME_MARKETS,
  WEEK_MARKETS,
  groupExposure,
  lineKey,
  sharpness,
  betFactCsv,
  type AdminPerson,
  type BetFactRow,
  type BoardChanges,
  type BoardLine,
  type BookState,
  type ExposureParlays,
  type ExposurePick,
  type OddsLogRow,
} from '../../lib/book';
import type { Game } from '../../lib/types';
import type { TeamInfo } from '../../lib/types';
import type { TeamLookup } from '../ui';
import { formatDecimal, formatLine, formatPrice } from '../../lib/odds';
import { bucks, easternTime } from './parts';

export type Act = (action: string, payload?: Record<string, unknown>) => Promise<Reply>;

const FIELD = 'min-h-11 w-full rounded-lg border border-faint/50 bg-page px-3 text-base text-ink';
const PRIMARY = 'min-h-11 w-full rounded-lg bg-accent px-4 text-sm font-extrabold text-page disabled:opacity-40';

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

/** The three-line button in the corner of the Sportsbook. Only the commissioner gets it. */
export function AdminButton({ open, alert, onToggle }: { open: boolean; alert: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={alert ? 'Commissioner menu: new lines needed' : 'Commissioner menu'}
      onClick={onToggle}
      className="relative flex size-11 shrink-0 items-center justify-center rounded-full bg-raised"
    >
      <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
      </svg>
      {alert && !open && <span aria-hidden className="absolute right-1 top-1 size-3 rounded-full bg-bad" />}
    </button>
  );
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
function Liabilities({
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

  // Take every line in a pool down, or put it back up.
  const toggleHold = async (keys: string[], down: boolean) => {
    const next = down ? [...new Set([...held, ...keys])] : held.filter((k) => !keys.includes(k));
    const reply = await act('riskset', { hold: next });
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
  const sharp = sharpness(data.picks, board);

  if (!groups.length && !data.parlays.bets) {
    return <p className="text-sm text-muted" data-liabilities>No open bets.</p>;
  }
  return (
    <div data-liabilities>
      <dl className="grid grid-cols-3 gap-2 text-sm">
        <div className="rounded-lg bg-card p-2">
          <dt className="text-xs text-muted">Open handle</dt>
          <dd className="font-bold tabular-nums" data-handle>{bucks(handle)}</dd>
        </div>
        <div className="rounded-lg bg-card p-2">
          <dt className="text-xs text-muted">Parlays</dt>
          <dd className="font-bold tabular-nums">{bucks(data.parlays.stake)}</dd>
        </div>
        <div className="rounded-lg bg-card p-2">
          <dt className="text-xs text-muted">If it all goes wrong</dt>
          <dd className="font-bold tabular-nums text-bad" data-ceiling>{bucks(ceiling)}</dd>
        </div>
      </dl>
      <p className="mt-1 text-xs text-muted">
        The last number is the worst case on every line at once. Parlays count as if every one hits. Real losses should
        be far smaller.
      </p>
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
                    {poolKeys.length > 0 && (
                      <button
                        type="button"
                        data-hold={g.key}
                        onClick={() => void toggleHold(poolKeys, !manual)}
                        className="min-h-9 rounded-full border border-line px-3 font-bold text-muted"
                      >
                        {manual ? 'Put back up' : 'Take down'}
                      </button>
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
              {![...GAME_MARKETS, ...WEEK_MARKETS].includes(g.market as never) && (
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
      {sharp.length > 0 && (
        <div className="mt-3 border-t border-line pt-3" data-sharp>
          <h4 className="text-sm font-bold">Who’s beating the market</h4>
          <p className="text-xs text-muted">
            How much better the current price is than the one each person took, in points of chance. Plus means they
            got ahead of a move. Few bets make this noisy.
          </p>
          <ul className="mt-1">
            {sharp.map((r) => (
              <li key={r.teamId} className="flex items-center justify-between gap-3 border-t border-line py-1.5 text-sm">
                <span className="min-w-0 truncate font-semibold">{who(r.teamId)}</span>
                <span className="shrink-0 tabular-nums text-xs text-muted">
                  {r.bets} {r.bets === 1 ? 'bet' : 'bets'} · {bucks(r.stake)}
                </span>
                <span className={`w-14 shrink-0 text-right font-bold tabular-nums ${r.clv > 0.05 ? 'text-in' : r.clv < -0.05 ? 'text-bad' : ''}`}>
                  {r.clv > 0 ? '+' : ''}
                  {r.clv.toFixed(1)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Every price and number the board has shown, newest first. */
function OddsHistory({ teams, games, act }: { teams: TeamLookup; games: readonly Game[]; act: Act }) {
  const [log, setLog] = useState<OddsLogRow[] | null>(null);
  const [error, setError] = useState('');
  const [all, setAll] = useState(false);

  const load = useCallback(async () => {
    const reply = await act('oddslog');
    if (reply.error) setError(reply.error);
    else {
      setError('');
      setLog(reply.log ?? []);
    }
  }, [act]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(timer);
  }, [load]);

  if (error) return <p className="text-sm font-semibold text-bad">{error}</p>;
  if (!log) return <p className="text-sm text-muted">Loading…</p>;
  if (!log.length) return <p className="text-sm text-muted" data-odds-log>No moves yet. Lines move once bets come in.</p>;
  const name = (id: string) => teams[id]?.name ?? id;
  const shown = all ? log : log.slice(0, 10);
  const show = (line: number | null, price: number, market: string) =>
    `${line === null ? '' : market === 'total' ? `${line} ` : `${formatLine(line)} `}${formatPrice(price)} (${formatDecimal(price)})`;
  return (
    <div data-odds-log>
      <ul>
        {shown.map((r) => {
          const text = describeBet(r, r.week, games, name);
          return (
            <li key={r.id} className="border-t border-line py-1.5">
              <div className="flex items-start justify-between gap-3">
                <p className="min-w-0 text-sm">
                  <span className="block font-semibold leading-tight">{text.title}</span>
                  <span className="block text-xs text-muted">{text.detail}</span>
                </p>
                <p className="shrink-0 text-right text-sm tabular-nums">
                  <span className="block font-bold">{show(r.line, r.price, r.market)}</span>
                  <span className="block text-xs text-muted">
                    from {show(r.postedLine, r.postedPrice, r.market)} · {easternTime(r.at)}
                  </span>
                </p>
              </div>
            </li>
          );
        })}
      </ul>
      {log.length > 10 && (
        <button type="button" onClick={() => setAll(!all)} className="min-h-10 text-sm font-semibold text-accent">
          {all ? 'Show fewer' : `Show all ${log.length}`}
        </button>
      )}
    </div>
  );
}

/** Every bet as one row, with a download for a spreadsheet. */
function BetFact({ act }: { act: Act }) {
  const [rows, setRows] = useState<BetFactRow[] | null>(null);
  const [error, setError] = useState('');
  const [all, setAll] = useState(false);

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

  if (error) return <p className="text-sm font-semibold text-bad">{error}</p>;
  if (!rows) return <p className="text-sm text-muted">Loading…</p>;

  const download = () => {
    const url = URL.createObjectURL(new Blob([betFactCsv(rows)], { type: 'text/csv' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `wonk-betfact-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };
  const shown = all ? rows : rows.slice(0, 15);
  const result = (r: BetFactRow) => (r.result === 'open' ? 'Open' : r.result === 'void' ? 'Refunded' : r.result === 'cashed' ? 'Cashed out' : r.result === 'won' ? 'Won' : 'Lost');

  return (
    <div data-betfact>
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted">{rows.length} {rows.length === 1 ? 'bet' : 'bets'}, newest first.</p>
        <button
          type="button"
          onClick={download}
          disabled={!rows.length}
          className="min-h-10 shrink-0 rounded-lg bg-raised px-3 text-sm font-bold disabled:opacity-40"
        >
          Download CSV
        </button>
      </div>
      {rows.length > 0 && (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[34rem] text-left text-xs tabular-nums">
            <thead className="text-muted">
              <tr>
                <th className="py-1 pr-2 font-semibold">Who</th>
                <th className="py-1 pr-2 font-semibold">Bet</th>
                <th className="py-1 pr-2 text-right font-semibold">Price</th>
                <th className="py-1 pr-2 text-right font-semibold">Stake</th>
                <th className="py-1 pr-2 text-right font-semibold">To win</th>
                <th className="py-1 pr-2 font-semibold">Result</th>
                <th className="py-1 text-right font-semibold">Net</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.bet_id} className="border-t border-line align-top" data-bet-row={r.bet_id}>
                  <td className="py-1 pr-2 font-semibold">{r.manager}</td>
                  <td className="py-1 pr-2">
                    {r.is_parlay ? `${r.legs}-leg parlay` : `${r.market.replace(/_/g, ' ')} ${r.pick}${r.line === null ? '' : ` ${r.line}`}`}
                    <span className="block text-muted">Wk {r.week}{r.matchup ? ` · ${r.matchup}` : ''}</span>
                  </td>
                  <td className="py-1 pr-2 text-right">
                    {formatPrice(r.price)}
                    <span className="block text-muted">{r.decimal_price.toFixed(2)}</span>
                  </td>
                  <td className="py-1 pr-2 text-right">{bucks(r.stake)}</td>
                  <td className="py-1 pr-2 text-right">{bucks(r.to_win)}</td>
                  <td className="py-1 pr-2">{result(r)}</td>
                  <td className={`py-1 text-right font-bold ${r.net === null ? 'text-muted' : r.net > 0 ? 'text-in' : r.net < 0 ? 'text-bad' : ''}`}>
                    {r.net === null ? '' : bucks(r.net)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > 15 && (
        <button type="button" onClick={() => setAll(!all)} className="min-h-10 text-sm font-semibold text-accent">
          {all ? 'Show fewer' : `Show all ${rows.length}`}
        </button>
      )}
      <p className="mt-1 text-xs text-muted">
        The same rows are in the database as <code>book_bet_fact</code>, with <code>book_leg_fact</code> for parlay legs.
      </p>
    </div>
  );
}

/** Who has made a PIN, who has been here lately, and a way to free a name. */
function People({ teams, act, me }: { teams: TeamLookup; act: Act; me: string }) {
  const [people, setPeople] = useState<AdminPerson[] | null>(null);
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState('');
  const [note, setNote] = useState('');
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    const reply = await act('admin');
    setNow(Date.now());
    if (reply.error) setError(reply.error);
    else {
      setError('');
      setPeople(reply.people ?? []);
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
                  {p.bets} {p.bets === 1 ? 'bet' : 'bets'}
                  {p.locked && <strong className="text-bad"> · Locked</strong>}
                </>
              ) : (
                'No PIN yet'
              )}
            </p>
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
function WhatMoved({ changes }: { changes: BoardChanges }) {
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
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-bold">
          What’s moved {changes.count > 0 && <span className="font-normal text-muted">· {changes.count} lines</span>}
        </h4>
        {changes.count > 0 && (
          <button type="button" onClick={copy} className="min-h-10 rounded-full border border-line px-4 text-sm font-bold">
            {copied ? 'Copied' : 'Copy'}
          </button>
        )}
      </div>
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
          <p className="text-xs text-muted">
            Compared with the lines up now. Re-posting also resets any price the betting has moved. Bets already placed
            keep their price.
          </p>
        </>
      )}
    </div>
  );
}

export function CommissionerTools({
  state,
  teams,
  games,
  onPost,
  canPrice,
  changes,
  act,
}: {
  state: BookState;
  teams: TeamLookup;
  games: readonly Game[];
  onPost: () => Promise<Reply>;
  canPrice: boolean;
  /** What a re-post would move, or null when nothing is up to compare with. */
  changes: BoardChanges | null;
  act: Act;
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

  return (
    <div className="space-y-3 rounded-xl border border-line p-3" data-admin>
      <h3 className="text-sm font-bold">Commissioner menu</h3>
      {week !== null && beforeCutoff ? (
        <>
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
            Enter all of the last week’s final scores first, and wait a minute for the site to pick them up. Bets
            already placed keep their price.
          </p>
        </>
      ) : (
        <p className="text-sm text-muted">
          {week === null
            ? 'No games are waiting. Enter the next matchups to open another week.'
            : `Week ${week} has closed. Post again once its final scores are in.`}
        </p>
      )}
      {message && (
        <p role="status" className={`text-sm font-semibold ${message.bad ? 'text-bad' : 'text-in'}`}>
          {message.text}
        </p>
      )}
      <div className="border-t border-line pt-3">
        <h3 className="mb-1 text-sm font-bold">Liabilities</h3>
        <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
          <button
            type="button"
            aria-pressed={state.settings.cashout?.enabled !== false}
            data-cashout-switch
            onClick={() => void act('cashoutset', { enabled: state.settings.cashout?.enabled === false })}
            className="min-h-10 rounded-full border border-line px-4 text-sm font-bold"
          >
            Cash out: {state.settings.cashout?.enabled === false ? 'off' : 'on'}
          </button>
          <button
            type="button"
            aria-pressed={state.settings.risk?.enabled !== false}
            data-risk-switch
            onClick={() => void act('riskset', { enabled: state.settings.risk?.enabled === false })}
            className="min-h-10 rounded-full border border-line px-4 text-sm font-bold"
          >
            Risk rules: {state.settings.risk?.enabled === false ? 'off' : 'on'}
          </button>
          <span className="text-xs text-muted">
            Risk rules shorten, cap and take down lines on their own when too much money piles up on one side.
            Bettors can sell weekly bets back for 20% off. Turn on “buying back” under a season-long line to get out from
            under it.
          </span>
        </div>
        <Liabilities
          teams={teams}
          games={games}
          act={act}
          board={state.board?.lines ?? []}
          bought={state.settings.cashout?.futures ?? []}
          held={state.settings.risk?.hold ?? []}
        />
      </div>
      <div className="border-t border-line pt-3">
        <h3 className="mb-1 text-sm font-bold">All bets</h3>
        <BetFact act={act} />
      </div>
      <div className="border-t border-line pt-3">
        <h3 className="mb-1 text-sm font-bold">Odds history</h3>
        <OddsHistory teams={teams} games={games} act={act} />
      </div>
      <div className="border-t border-line pt-3">
        <h3 className="mb-1 text-sm font-bold">People</h3>
        <People teams={teams} act={act} me={state.me?.teamId ?? ''} />
      </div>
    </div>
  );
}
