'use client';

import { useCallback, useMemo, useState } from 'react';
import { usePolling } from '../../hooks/usePolling';
import { bestLineup, POSITIONS, weekOutlook, type Position, type RosterMeta, type RosterPlayer } from '../../lib/commish';
import type { TeamInfo } from '../../lib/types';
import type { TeamLookup } from '../ui';
import { PRIMARY, type Act } from './Account';

interface Loaded {
  players: RosterPlayer[];
  meta: RosterMeta | null;
  adjust: Record<string, Record<string, number>>;
  savedAt: string | null;
  asOf: string | null;
}

interface Draft {
  players: RosterPlayer[];
  adjust: Record<string, number>;
}

const NUM = 'min-h-11 w-[4.25rem] rounded-lg border border-faint/50 bg-page px-2 text-right text-base tabular-nums text-ink';
const POS_ORDER: Record<string, number> = { QB: 0, RB: 1, WR: 2, TE: 3, K: 4, DEF: 5 };
const round1 = (n: number) => Math.round(n * 10) / 10;
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(1)}`;

/** Each team's roster and what every player is projected to score, editable from a phone. */
export function Rosters({ act, teams, teamList, onToast }: { act: Act; teams: TeamLookup; teamList: readonly TeamInfo[]; onToast: (m: string) => void }) {
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState('');
  const [teamId, setTeamId] = useState(teamList[0]?.id ?? '');
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [newPlayer, setNewPlayer] = useState({ name: '', pos: 'RB' as Position, nfl: '', w: {} as Record<string, string> });

  const load = useCallback(async () => {
    const r = (await act('roster_get')) as unknown as {
      error?: string;
      players?: RosterPlayer[];
      meta?: RosterMeta | null;
      adjust?: Loaded['adjust'];
      outlook?: { savedAt?: string; asOf?: string } | null;
    };
    if (r.error) return setError(r.error);
    setError('');
    setData({ players: r.players ?? [], meta: r.meta ?? null, adjust: r.adjust ?? {}, savedAt: r.outlook?.savedAt ?? null, asOf: r.outlook?.asOf ?? null });
  }, [act]);
  // Loaded once; edits are held here, so a refresh must not wipe them. Only reload when nothing is being edited.
  usePolling(() => (Object.keys(drafts).length ? undefined : load()), 120_000);

  const weeks = (data?.meta?.weeks ?? [16, 17]).map(String);
  const saved: Draft = useMemo(
    () => ({ players: (data?.players ?? []).filter((p) => p.teamId === teamId).map((p) => ({ ...p, weeks: { ...p.weeks } })), adjust: { ...(data?.adjust[teamId] ?? {}) } }),
    [data, teamId],
  );
  const draft = drafts[teamId] ?? saved;
  const dirty = drafts[teamId] !== undefined;
  const set = (next: Draft) => setDrafts({ ...drafts, [teamId]: next });
  const meta = data?.meta ?? null;

  const outlook = (w: string) => (meta ? weekOutlook(draft.players, meta, teamId, w, draft.adjust[w] ?? 0) : 0);
  const lineups = useMemo(() => (meta ? weeks.map((w) => ({ w, ...bestLineup(draft.players, w, meta.floors[w]) })) : []), [meta, weeks.join(','), draft.players]); // eslint-disable-line react-hooks/exhaustive-deps

  const edit = (i: number, w: string, text: string) => {
    const players = draft.players.map((p, at) => {
      if (at !== i) return p;
      const next = { ...p.weeks };
      if (text.trim() === '' || Number.isNaN(Number(text))) next[w] = 0;
      else next[w] = Number(text);
      return { ...p, weeks: next };
    });
    set({ ...draft, players });
  };
  const out = (i: number) => set({ ...draft, players: draft.players.map((p, at) => (at === i ? { ...p, weeks: Object.fromEntries(weeks.map((w) => [w, 0])) } : p)) });
  const drop = (i: number) => set({ ...draft, players: draft.players.filter((_, at) => at !== i) });
  const add = () => {
    const name = newPlayer.name.trim();
    if (!name) return;
    const weeksOf = Object.fromEntries(weeks.map((w) => [w, Number(newPlayer.w[w] ?? 0) || 0]));
    set({ ...draft, players: [...draft.players, { teamId, name, pos: newPlayer.pos, nfl: newPlayer.nfl.toUpperCase().slice(0, 4), tag: '', weeks: weeksOf }] });
    setNewPlayer({ name: '', pos: newPlayer.pos, nfl: '', w: {} });
    setAdding(false);
  };
  const nudge = (w: string, by: number) => set({ ...draft, adjust: { ...draft.adjust, [w]: round1((draft.adjust[w] ?? 0) + by) } });

  const save = async () => {
    if (!meta) return;
    setBusy(true);
    const reply = (await act('roster_save', {
      teamId,
      players: draft.players.map((p) => ({ name: p.name, pos: p.pos, nfl: p.nfl, tag: p.tag, weeks: p.weeks })),
      adjust: draft.adjust,
      weeks: Object.fromEntries(weeks.map((w) => [w, outlook(w)])),
    })) as unknown as { error?: string };
    setBusy(false);
    if (reply.error) return setError(reply.error);
    setError('');
    const { [teamId]: _gone, ...rest } = drafts; // eslint-disable-line @typescript-eslint/no-unused-vars
    setDrafts(rest);
    await load();
    onToast('Roster saved. Re-post the lines to price it in.');
  };

  if (error && !data) return <p role="alert" className="text-sm font-semibold text-bad">{error}</p>;
  if (!data) return <p className="text-sm text-muted">Loading rosters…</p>;
  if (!meta) return <p className="text-sm text-muted">No rosters are stored yet.</p>;

  const sorted = draft.players.map((p, i) => ({ p, i })).sort((a, b) => POS_ORDER[a.p.pos] - POS_ORDER[b.p.pos] || (b.p.weeks[weeks[0]] ?? 0) - (a.p.weeks[weeks[0]] ?? 0));
  const starters = new Set(lineups[0]?.slots.filter((s) => !s.waiver).map((s) => `${s.pos}:${s.name}`) ?? []);

  return (
    <div className="space-y-3" data-rosters>
      <select aria-label="Team" value={teamId} onChange={(e) => setTeamId(e.target.value)} className="min-h-11 w-full rounded-lg border border-faint/50 bg-page px-2 text-base">
        {teamList.map((t) => (
          <option key={t.id} value={t.id}>
            {t.manager ? `${t.manager} · ${t.name}` : t.name}
            {drafts[t.id] ? ' •' : ''}
          </option>
        ))}
      </select>
      <p className="text-xs text-muted">
        Projections are points per week. Zero a player to rule him out; the next best player at that spot steps in. Names stay here and never reach the league.
        {data.savedAt ? ` Last edited ${new Date(data.savedAt).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.` : ''}
      </p>

      <div className="grid grid-cols-2 gap-2 rounded-xl bg-card p-3" data-roster-outlook>
        {weeks.map((w) => {
          const o = outlook(w);
          return (
            <div key={w} className="text-sm">
              <p className="text-xs text-muted">Week {w} vs usual</p>
              <p className={`text-lg font-extrabold tabular-nums ${o > 0.05 ? 'text-in' : o < -0.05 ? 'text-bad' : ''}`}>{signed(o)}</p>
              <p className="flex items-center gap-1 text-xs text-muted">
                Manual
                <button type="button" aria-label={`Week ${w} minus one point`} onClick={() => nudge(w, -1)} className="grid size-9 place-items-center rounded-full border border-line text-base font-bold text-ink">
                  −
                </button>
                <b className="min-w-8 text-center text-ink tabular-nums">{signed(draft.adjust[w] ?? 0)}</b>
                <button type="button" aria-label={`Week ${w} plus one point`} onClick={() => nudge(w, 1)} className="grid size-9 place-items-center rounded-full border border-line text-base font-bold text-ink">
                  +
                </button>
              </p>
            </div>
          );
        })}
      </div>

      <ul>
        {sorted.map(({ p, i }) => {
          const starting = starters.has(`${p.pos}:${p.name}`);
          return (
            <li key={`${p.name}-${i}`} className="border-t border-line py-2" data-player={p.name}>
              <div className="flex items-center justify-between gap-2">
                <p className="min-w-0 text-sm">
                  <b className="block truncate leading-tight">{p.name}</b>
                  <span className="text-xs text-muted">
                    {p.pos}
                    {p.nfl ? ` · ${p.nfl}` : ''}
                    {p.tag ? ` · ${p.tag}` : ''}
                    {starting ? ' · starting' : ' · bench'}
                  </span>
                </p>
                <div className="flex shrink-0 items-center gap-1.5">
                  {weeks.map((w) => (
                    <input key={w} aria-label={`${p.name} week ${w}`} inputMode="decimal" className={NUM} value={String(p.weeks[w] ?? 0)} onChange={(e) => edit(i, w, e.target.value)} onFocus={(e) => e.target.select()} />
                  ))}
                </div>
              </div>
              <div className="mt-1 flex gap-3 text-xs font-semibold">
                <button type="button" className="min-h-8 text-bad" onClick={() => out(i)}>
                  Out
                </button>
                <button type="button" className="min-h-8 text-muted" onClick={() => drop(i)}>
                  Remove
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      {adding ? (
        <div className="space-y-2 rounded-xl border border-line p-3">
          <input aria-label="Player name" placeholder="Player name" value={newPlayer.name} onChange={(e) => setNewPlayer({ ...newPlayer, name: e.target.value })} className="min-h-11 w-full rounded-lg border border-faint/50 bg-page px-3 text-base" />
          <div className="flex gap-2">
            <select aria-label="Position" value={newPlayer.pos} onChange={(e) => setNewPlayer({ ...newPlayer, pos: e.target.value as Position })} className="min-h-11 rounded-lg border border-faint/50 bg-page px-2 text-base">
              {POSITIONS.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
            <input aria-label="NFL team" placeholder="NFL" maxLength={4} value={newPlayer.nfl} onChange={(e) => setNewPlayer({ ...newPlayer, nfl: e.target.value })} className="min-h-11 w-20 rounded-lg border border-faint/50 bg-page px-2 text-base uppercase" />
            {weeks.map((w) => (
              <input key={w} aria-label={`Week ${w} projection`} placeholder={`W${w}`} inputMode="decimal" value={newPlayer.w[w] ?? ''} onChange={(e) => setNewPlayer({ ...newPlayer, w: { ...newPlayer.w, [w]: e.target.value } })} className={NUM} />
            ))}
          </div>
          <div className="flex gap-2">
            <button type="button" className={PRIMARY} onClick={add} disabled={!newPlayer.name.trim()}>
              Add to roster
            </button>
            <button type="button" className="min-h-11 shrink-0 rounded-lg border border-line px-4 text-sm font-bold" onClick={() => setAdding(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="min-h-11 w-full rounded-lg border border-line px-4 text-sm font-bold" onClick={() => setAdding(true)}>
          Add a player
        </button>
      )}

      {error && (
        <p role="alert" className="text-sm font-semibold text-bad">
          {error}
        </p>
      )}
      <button type="button" className={PRIMARY} disabled={busy || !dirty} onClick={save}>
        {busy ? 'Saving…' : dirty ? `Save ${teams[teamId]?.name ?? 'roster'}` : 'No changes'}
      </button>
      {dirty && (
        <button
          type="button"
          className="min-h-10 w-full text-sm font-semibold text-muted"
          onClick={() => {
            const { [teamId]: _gone, ...rest } = drafts; // eslint-disable-line @typescript-eslint/no-unused-vars
            setDrafts(rest);
          }}
        >
          Discard changes
        </button>
      )}
    </div>
  );
}
