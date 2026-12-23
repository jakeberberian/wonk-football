'use client';

import { useCallback, useMemo, useState } from 'react';
import { usePolling } from '../../hooks/usePolling';
import { agoWords, type UsageRow } from '../../lib/commish';
import type { TeamLookup } from '../ui';
import type { Act } from './Account';

const SCREEN_WORDS: Record<string, string> = {
  picks: 'Picks',
  path: 'Path',
  bracket: 'Bracket',
  odds: 'Wonk Book',
  research: 'Research',
};

/** "odds/manager" → "Wonk Book · manager". Unknown screens show as typed. */
function screenWords(screen: string): string {
  const [head, ...rest] = screen.replace(/^#/, '').split('/');
  const word = SCREEN_WORDS[head] ?? head ?? 'Home';
  return rest.length ? `${word} · ${rest.join(' / ')}` : word || 'Home';
}

const dayWords = (day: string): string =>
  new Date(`${day}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', weekday: 'short' });

/** Who has been looking at the site, and at what. Counts are directional: a person on two devices shows as two. */
export function Usage({ act, teams }: { act: Act; teams: TeamLookup }) {
  const [rows, setRows] = useState<UsageRow[] | null>(null);
  const [since, setSince] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [hideMe, setHideMe] = useState(true);
  const [by, setBy] = useState<'person' | 'screen' | 'day'>('person');

  const load = useCallback(async () => {
    const reply = (await act('usage')) as unknown as { error?: string; rows?: UsageRow[]; since?: string | null };
    if (reply.error) setError(reply.error);
    else if (reply.rows) {
      setError('');
      setRows(reply.rows);
      setSince(reply.since ?? null);
    }
  }, [act]);
  usePolling(load, 60_000);

  const label = (team: string | null) => (team ? (teams[team]?.manager ? `${teams[team].manager} · ${teams[team].name}` : (teams[team]?.name ?? team)) : 'Not signed in');

  const visible = useMemo(() => (rows ?? []).filter((r) => !(hideMe && r.me)), [rows, hideMe]);
  const grouped = useMemo(() => {
    const map = new Map<string, { key: string; views: number; devices: number; last: string }>();
    for (const r of visible) {
      const key = by === 'person' ? label(r.team) : by === 'screen' ? screenWords(r.screen) : r.day;
      const g = map.get(key) ?? { key, views: 0, devices: 0, last: r.last_at };
      g.views += r.views;
      // Devices are counted per row, so across days this overcounts a little. It is a directional number.
      g.devices = Math.max(g.devices, r.devices);
      if (r.last_at > g.last) g.last = r.last_at;
      map.set(key, g);
    }
    return [...map.values()].sort((a, b) => (by === 'day' ? b.key.localeCompare(a.key) : b.views - a.views));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, by, teams]);
  const totalViews = visible.reduce((a, r) => a + r.views, 0);

  if (error) return <p role="alert" className="text-sm font-semibold text-bad">{error}</p>;
  if (!rows) return <p className="text-sm text-muted">Loading usage…</p>;

  return (
    <div className="space-y-3" data-usage>
      <label className="flex min-h-10 items-center gap-2 text-sm font-semibold">
        <input type="checkbox" checked={hideMe} onChange={(e) => setHideMe(e.target.checked)} className="size-5" />
        Exclude me
      </label>
      <div role="group" aria-label="Group usage" className="flex gap-1.5">
        {(['person', 'screen', 'day'] as const).map((v) => (
          <button
            key={v}
            type="button"
            aria-pressed={by === v}
            onClick={() => setBy(v)}
            className={`min-h-9 rounded-full border px-3 text-sm font-semibold ${by === v ? 'border-accent bg-accent text-page' : 'border-line'}`}
          >
            By {v}
          </button>
        ))}
      </div>
      <p className="text-sm text-muted" data-usage-summary>
        {totalViews} {totalViews === 1 ? 'view' : 'views'}
        {since ? ` since ${dayWords(new Date(since).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }))}` : ''}. Each browser is
        counted once; someone on two devices shows twice, and a cleared browser looks new.
      </p>
      {!grouped.length && <p className="text-sm text-muted">No visits yet.</p>}
      {grouped.length > 0 && (
        <table className="w-full text-sm tabular-nums">
          <thead>
            <tr className="text-left text-xs text-muted">
              <th className="pb-1 font-medium">{by === 'person' ? 'Person' : by === 'screen' ? 'Screen' : 'Day'}</th>
              <th className="pb-1 text-right font-medium">Views</th>
              <th className="pb-1 text-right font-medium">Last</th>
            </tr>
          </thead>
          <tbody>
            {grouped.map((g) => (
              <tr key={g.key} className="border-t border-line">
                <td className="py-1.5 pr-2 font-semibold">{by === 'day' ? dayWords(g.key) : g.key}</td>
                <td className="py-1.5 text-right">{g.views}</td>
                <td className="py-1.5 text-right text-muted">{agoWords(g.last)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
