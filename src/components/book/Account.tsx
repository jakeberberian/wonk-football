'use client';

import { useState } from 'react';
import type { Reply } from '../../hooks/useBook';
import type { BookState } from '../../lib/book';
import type { TeamInfo } from '../../lib/types';
import type { TeamLookup } from '../ui';
import { bucks } from './parts';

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

/** Only the commissioner sees this: put up new prices, or free a name. */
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
  const [target, setTarget] = useState('');
  const [confirming, setConfirming] = useState(false);
  const week = state.nextWeek;
  const beforeCutoff = state.nextClosesAt !== null && new Date(state.now) < new Date(state.nextClosesAt);
  const current = state.board !== null && !state.board.stale && state.board.week === week;
  const others = state.claimed.filter((id) => id !== state.me?.teamId);
  const waiting = week !== null && beforeCutoff && !current;

  const post = async () => {
    setBusy(true);
    const reply = await onPost();
    setBusy(false);
    setMessage(reply.error ? { text: reply.error, bad: true } : { text: `Week ${week} lines are up.`, bad: false });
  };

  const reset = async () => {
    const reply = await act('reset', { teamId: target });
    setConfirming(false);
    setMessage(
      reply.error
        ? { text: reply.error, bad: true }
        : { text: `${teams[target].name} can now make a new PIN.`, bad: false },
    );
    setTarget('');
  };

  return (
    <details className="rounded-xl border border-line px-3" open={waiting}>
      <summary className="min-h-11 py-2.5 text-sm font-bold">
        Commissioner tools{waiting ? ': new lines needed' : ''}
      </summary>
      <div className="space-y-3 pb-3">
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
        {others.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
            <label className="min-w-0 flex-1">
              <span className="sr-only">Reset a PIN for</span>
              <select
                value={target}
                onChange={(e) => {
                  setTarget(e.target.value);
                  setConfirming(false);
                }}
                className={FIELD}
              >
                <option value="">Reset someone’s PIN…</option>
                {others.map((id) => (
                  <option key={id} value={id}>
                    {teams[id].manager} · {teams[id].name}
                  </option>
                ))}
              </select>
            </label>
            {target && (
              <button
                type="button"
                onClick={confirming ? reset : () => setConfirming(true)}
                className="min-h-11 rounded-lg bg-bad-soft px-4 text-sm font-bold text-bad"
              >
                {confirming ? 'Tap again to reset' : 'Reset PIN'}
              </button>
            )}
          </div>
        )}
        {message && (
          <p role="status" className={`text-sm font-semibold ${message.bad ? 'text-bad' : 'text-in'}`}>
            {message.text}
          </p>
        )}
      </div>
    </details>
  );
}
