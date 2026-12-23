'use client';

import { useCallback, useMemo, useState } from 'react';
import type { Reply } from '../../hooks/useBook';
import {
  type AdminPerson,
  type BoardChanges,
  type BookState,
  type ExposureParlays,
  type ExposurePick,
} from '../../lib/book';
import type { TeamInfo } from '../../lib/types';
import type { TeamLookup } from '../ui';
import { personBooks, riskLimits } from '../../lib/bookmaker';
import { bucks, easternTime } from './parts';
import { usePolling } from '../../hooks/usePolling';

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

  usePolling(load);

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
