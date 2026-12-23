'use client';

import { useMemo, useState } from 'react';
import type { Game } from '../../lib/types';
import type { TeamLookup } from '../ui';
import { PRIMARY, type Act } from './Account';

const FIELD = 'min-h-11 w-20 rounded-lg border border-faint/50 bg-page px-2 text-right text-base tabular-nums text-ink';

/** The week's chores from a phone: type the final scores, then close the week. */
export function WeekTools({ act, games, teams }: { act: Act; games: readonly Game[]; teams: TeamLookup }) {
  // The week being finished: the earliest one that still has a game not final, else the last one.
  const week = useMemo(() => {
    const open = games.filter((g) => g.status !== 'final').map((g) => g.week);
    return open.length ? Math.min(...open) : Math.max(0, ...games.map((g) => g.week));
  }, [games]);
  const weekGames = useMemo(() => games.filter((g) => g.week === week), [games, week]);
  const [scores, setScores] = useState<Record<string, { a: string; b: string }>>({});
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const value = (g: Game, side: 'a' | 'b') => scores[g.id]?.[side] ?? (g.status === 'final' || g.scoreA + g.scoreB > 0 ? String(side === 'a' ? g.scoreA : g.scoreB) : '');
  const edited = weekGames.filter((g) => scores[g.id]);
  const name = (id: string) => teams[id]?.name ?? id;

  const run = async (action: 'scoreset' | 'closeweek', payload: Record<string, unknown>, done: (r: Record<string, unknown>) => string) => {
    setBusy(true);
    setMessage(null);
    const reply = (await act(action, payload)) as unknown as Record<string, unknown> & { error?: string };
    setBusy(false);
    if (reply.error) setMessage({ text: reply.error, bad: true });
    else setMessage({ text: done(reply), bad: false });
    return !reply.error;
  };

  const save = async () => {
    const payload = edited.map((g) => ({ id: g.id, a: Number(value(g, 'a')), b: Number(value(g, 'b')) }));
    if (payload.some((p) => !Number.isFinite(p.a) || !Number.isFinite(p.b))) {
      setMessage({ text: 'Fill in both scores for each game you changed.', bad: true });
      return;
    }
    if (await run('scoreset', { games: payload }, (r) => `Saved ${r.saved ?? payload.length} ${payload.length === 1 ? 'game' : 'games'} as final. The site picks them up within a minute.`)) {
      setScores({});
    }
  };

  const close = async () => {
    setConfirming(false);
    await run('closeweek', { week }, (r) => `${r.label}. ${Number(r.added) > 0 ? `Added ${r.added} Week ${week + 1} playoff ${Number(r.added) === 1 ? 'game' : 'games'}.` : 'Nothing new to add.'}`);
  };

  if (!weekGames.length) return <p className="text-sm text-muted">No games to work on.</p>;

  return (
    <div className="space-y-3" data-week-tools>
      <h3 className="text-base font-bold">Week {week} scores</h3>
      <ul>
        {weekGames.map((g) => (
          <li key={g.id} className="flex items-center justify-between gap-2 border-t border-line py-2">
            <span className="min-w-0 flex-1 truncate text-sm font-semibold">{name(g.teamAId)}</span>
            <input aria-label={`${name(g.teamAId)} score`} inputMode="decimal" className={FIELD} value={value(g, 'a')} onChange={(e) => setScores({ ...scores, [g.id]: { a: e.target.value, b: value(g, 'b') } })} />
            <span className="text-muted">–</span>
            <input aria-label={`${name(g.teamBId)} score`} inputMode="decimal" className={FIELD} value={value(g, 'b')} onChange={(e) => setScores({ ...scores, [g.id]: { a: value(g, 'a'), b: e.target.value } })} />
            <span className="min-w-0 flex-1 truncate text-right text-sm font-semibold">{name(g.teamBId)}</span>
          </li>
        ))}
      </ul>
      <button type="button" className={PRIMARY} disabled={busy || !edited.length} onClick={save}>
        {edited.length ? `Save ${edited.length} ${edited.length === 1 ? 'game' : 'games'} as final` : 'Save scores'}
      </button>
      <div className="border-t border-line pt-3">
        {confirming ? (
          <div className="space-y-2">
            <p className="text-sm">Close Week {week}? Every game must be final. This labels the site and, in the playoffs, adds the next round.</p>
            <div className="flex gap-2">
              <button type="button" className={PRIMARY} disabled={busy} onClick={close}>
                Close Week {week}
              </button>
              <button type="button" className="min-h-11 shrink-0 rounded-lg border border-line px-4 text-sm font-bold" onClick={() => setConfirming(false)}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className="min-h-11 w-full rounded-lg border border-accent px-4 text-sm font-extrabold text-accent disabled:opacity-40" disabled={busy} onClick={() => setConfirming(true)}>
            Close Week {week}
          </button>
        )}
      </div>
      {message && (
        <p role={message.bad ? 'alert' : 'status'} className={`text-sm font-semibold ${message.bad ? 'text-bad' : 'text-in'}`}>
          {message.text}
        </p>
      )}
    </div>
  );
}
