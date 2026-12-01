'use client';

import { useCallback, useEffect, useState } from 'react';
import type { Reply } from '../../hooks/useBook';
import type { AdminPerson, BookState } from '../../lib/book';
import type { TeamInfo } from '../../lib/types';
import type { TeamLookup } from '../ui';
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
export function SignIn({ teams, claimed, act }: { teams: readonly TeamInfo[]; claimed: readonly string[]; act: Act }) {
  const [teamId, setTeamId] = useState('');
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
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
      <label className="block text-sm font-semibold">
        Name
        <select
          value={teamId}
          onChange={(e) => {
            setTeamId(e.target.value);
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
}: {
  state: BookState;
  teams: TeamLookup;
  teamList: readonly TeamInfo[];
  act: Act;
  signOut: () => void;
  open: boolean;
  onToggle: () => void;
}) {
  const me = state.me;
  if (!me) {
    return (
      <div className="rounded-xl bg-card p-3">
        <div className="flex items-center justify-between gap-3">
          <p className="min-w-0 text-sm">
            <span className="block font-bold">Everyone starts with {bucks(state.settings.bankroll)}</span>
            <span className="text-muted">Sign in to place bets.</span>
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

/** The name in the corner of every page: sign in, or see who you are signed in as. */
export function HeaderAccount({ state, teams, open, onToggle }: { state: BookState | null; teams: TeamLookup; open: boolean; onToggle: () => void }) {
  const me = state?.me;
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      data-account
      className={`min-h-10 max-w-[9rem] shrink-0 truncate rounded-full px-4 text-sm font-extrabold ${me ? 'bg-raised text-ink' : 'bg-accent text-page'}`}
    >
      {me ? teams[me.teamId].manager : 'Sign in'}
    </button>
  );
}

/** Opens under the header: sign in or create a PIN, or sign out. */
export function AccountPanel({
  state,
  unavailable,
  teams,
  teamList,
  act,
  signOut,
  onSignedIn,
  onOpenBook,
}: {
  state: BookState | null;
  unavailable: boolean;
  teams: TeamLookup;
  teamList: readonly TeamInfo[];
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
    <div className="rounded-xl bg-card p-3" data-account-panel>
      {unavailable ? (
        <p className="text-sm text-muted">Betting isn’t set up here.</p>
      ) : !state ? (
        <p className="text-sm text-muted">One moment…</p>
      ) : me ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 text-sm">
            <span className="block font-bold">{teams[me.teamId].manager}</span>
            <span className="block truncate text-muted">
              {teams[me.teamId].name} · {bucks(me.available)} to bet
            </span>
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
        <div className="space-y-2">
          <p className="text-sm font-bold">Sign in to the Wonk Sportsbook</p>
          <SignIn teams={teamList} claimed={state.claimed} act={signIn} />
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
export function CommissionerTools({
  state,
  teams,
  onPost,
  canPrice,
  act,
}: {
  state: BookState;
  teams: TeamLookup;
  onPost: () => Promise<Reply>;
  canPrice: boolean;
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
        <h3 className="mb-1 text-sm font-bold">People</h3>
        <People teams={teams} act={act} me={state.me?.teamId ?? ''} />
      </div>
    </div>
  );
}
