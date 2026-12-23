'use client';

import { useMemo, useState } from 'react';
import { betFactCsv, describeBet, MARKET_TITLES, type BetFactRow, type Market } from '../../lib/book';
import { betClass, bookBy, CLASS_TITLES, easternDay, type BookRow } from '../../lib/bookmaker';
import { agoWords, lastSessions, summarizePeople, type CommishData } from '../../lib/commish';
import { formatPrice } from '../../lib/odds';
import type { Game } from '../../lib/types';
import type { TeamLookup } from '../ui';
import { bucks, easternTime } from './parts';

type Status = 'all' | 'open' | 'won' | 'lost' | 'cashed' | 'void';
type Group = 'bets' | 'person' | 'kind' | 'market' | 'selection' | 'day';
type Shape = '' | 'single' | 'parlay' | 'free';

const STATUS: ReadonlyArray<[Status, string]> = [
  ['all', 'All'],
  ['open', 'Open'],
  ['won', 'Won'],
  ['lost', 'Lost'],
  ['cashed', 'Cashed'],
  ['void', 'Refunded'],
];
const GROUPS: ReadonlyArray<[Group, string]> = [
  ['bets', 'Each bet'],
  ['person', 'Person'],
  ['kind', 'Market type'],
  ['market', 'Market'],
  ['selection', 'Selection'],
  ['day', 'Day'],
];
const RESULT_WORDS: Record<BetFactRow['result'], string> = {
  open: 'Open',
  won: 'Won',
  lost: 'Lost',
  void: 'Refunded',
  cashed: 'Cashed out',
};
const SELECT = 'min-h-10 min-w-0 flex-1 rounded-lg border border-faint/50 bg-page px-2 text-sm text-ink';
const signed = (n: number): string => `${n < 0 ? '−' : n > 0 ? '+' : ''}${bucks(Math.abs(n))}`;
const dayWords = (day: string): string =>
  new Date(`${day}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', weekday: 'short' });

/** Every bet, with the questions a bookmaker asks of them: who, what, when, how much, and how it ended. */
export function Ledger({ data, teams, games }: { data: CommishData | null; teams: TeamLookup; games: readonly Game[] }) {
  const [status, setStatus] = useState<Status>('all');
  const [group, setGroup] = useState<Group>('bets');
  const [person, setPerson] = useState('');
  const [week, setWeek] = useState('');
  const [day, setDay] = useState('');
  const [kind, setKind] = useState('');
  const [shape, setShape] = useState<Shape>('');
  const [stake, setStake] = useState('');
  const [text, setText] = useState('');
  const [all, setAll] = useState(false);
  const [drill, setDrill] = useState<{ by: Group; key: string } | null>(null);

  const name = (id: string) => teams[id]?.name ?? id;
  const rows = data?.bets ?? [];
  const today = easternDay(data?.now ?? new Date().toISOString());
  const sessions = useMemo(() => lastSessions(rows), [rows]);

  const wordsOf = (r: BetFactRow) =>
    r.is_parlay
      ? { title: `${r.legs ?? 0}-leg parlay`, detail: `Week ${r.week}` }
      : (() => {
          const t = describeBet({ market: r.market as Market, gameId: r.game_id, pick: r.pick, line: r.line }, r.week, games, name);
          return { title: t.title, detail: t.detail.replace(/ · $/, '') };
        })();

  const keyOf = (by: Group, r: BetFactRow): string => {
    switch (by) {
      case 'person':
        return r.manager || name(r.team_id);
      case 'kind':
        return CLASS_TITLES[betClass(r.market)];
      case 'market':
        return r.market === 'parlay' ? 'Parlay' : MARKET_TITLES[r.market as Market] ?? r.market;
      case 'selection':
        return r.is_parlay ? `Parlay · Week ${r.week}` : `${wordsOf(r).title} · ${wordsOf(r).detail}`;
      case 'day':
        return easternDay(r.placed_at);
      default:
        return String(r.bet_id);
    }
  };

  const matching = useMemo(() => {
    const [lo, hi] = stake.split('-').map((s) => Number(s));
    const needle = text.trim().toLowerCase();
    return rows
      .filter((r) => {
        if (status !== 'all' && r.result !== status) return false;
        if (person && r.team_id !== person) return false;
        if (week && String(r.week) !== week) return false;
        if (day === 'session' ? !sessions.get(r.team_id)?.ids.has(r.bet_id) : day && easternDay(r.placed_at) !== day) return false;
        if (kind && CLASS_TITLES[betClass(r.market)] !== kind) return false;
        if (shape === 'single' && r.is_parlay) return false;
        if (shape === 'parlay' && !r.is_parlay) return false;
        if (shape === 'free' && !r.free) return false;
        if (stake) {
          if (Number.isFinite(lo) && r.stake < lo) return false;
          if (Number.isFinite(hi) && stake.includes('-') && r.stake > hi) return false;
        }
        if (needle) {
          const t = wordsOf(r);
          if (!`${t.title} ${t.detail} ${r.manager} ${r.team_name}`.toLowerCase().includes(needle)) return false;
        }
        return true;
      })
      .sort((a, b) => b.placed_at.localeCompare(a.placed_at));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, status, person, week, day, kind, shape, stake, text, sessions, games]);

  const books = useMemo(() => bookBy(matching, () => 'all')[0], [matching]);
  const grouped = useMemo(() => {
    if (group === 'bets') return [] as BookRow[];
    return bookBy(matching, (r) => keyOf(group, r)).sort((a, b) => (group === 'day' ? b.key.localeCompare(a.key) : b.handle - a.handle));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matching, group, games]);
  const people = useMemo(() => (data ? summarizePeople(data.people, rows) : []), [data, rows]);
  const personBy = useMemo(() => new Map(people.map((p) => [p.teamId, p])), [people]);
  const teamOf = useMemo(() => new Map(rows.map((r) => [r.manager || name(r.team_id), r.team_id])), [rows]); // eslint-disable-line react-hooks/exhaustive-deps

  const weeks = [...new Set(rows.map((r) => r.week))].sort((a, b) => b - a);
  const days = [...new Set(rows.map((r) => easternDay(r.placed_at)))].sort().reverse();
  const bettors = [...new Map(rows.map((r) => [r.team_id, r.manager || name(r.team_id)])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const filtered = status !== 'all' || person || week || day || kind || shape || stake || text;
  const clear = () => {
    setStatus('all');
    setPerson('');
    setWeek('');
    setDay('');
    setKind('');
    setShape('');
    setStake('');
    setText('');
    setDrill(null);
  };
  const download = () => {
    const blob = new Blob([betFactCsv(matching)], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `wonk-book-bets-${today}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  if (!data) return <p className="text-sm text-muted">Loading the ledger…</p>;

  const detailRows = drill ? matching.filter((r) => keyOf(drill.by, r) === drill.key) : [];
  const list = drill ? detailRows : group === 'bets' ? matching : [];
  const shown = all ? list : list.slice(0, 25);
  const toPay = matching.reduce((a, r) => a + (r.result === 'open' && !r.voided ? r.to_win + (r.free ? 0 : r.stake) : 0), 0);

  return (
    <div className="space-y-3" data-ledger>
      <div role="group" aria-label="Bet status" className="flex flex-wrap gap-1.5">
        {STATUS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={status === value}
            onClick={() => setStatus(value)}
            className={`min-h-9 rounded-full border px-3 text-sm font-semibold ${status === value ? 'border-accent bg-accent text-page' : 'border-line'}`}
          >
            {label}
            {value !== 'all' && <span className="ml-1 opacity-70">{rows.filter((r) => r.result === value).length}</span>}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        <select aria-label="Person" value={person} onChange={(e) => setPerson(e.target.value)} className={SELECT}>
          <option value="">Everyone</option>
          {bettors.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
        <select aria-label="Week" value={week} onChange={(e) => setWeek(e.target.value)} className={SELECT}>
          <option value="">All weeks</option>
          {weeks.map((w) => (
            <option key={w} value={w}>
              Week {w}
            </option>
          ))}
        </select>
        <select aria-label="Day" value={day} onChange={(e) => setDay(e.target.value)} className={SELECT}>
          <option value="">Any day</option>
          <option value="session">Last session</option>
          {days.map((d) => (
            <option key={d} value={d}>
              {d === today ? 'Today' : dayWords(d)}
            </option>
          ))}
        </select>
        <select aria-label="Market type" value={kind} onChange={(e) => setKind(e.target.value)} className={SELECT}>
          <option value="">All types</option>
          {Object.values(CLASS_TITLES).map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <select aria-label="Bet shape" value={shape} onChange={(e) => setShape(e.target.value as Shape)} className={SELECT}>
          <option value="">Singles and parlays</option>
          <option value="single">Singles</option>
          <option value="parlay">Parlays</option>
          <option value="free">Free parlays</option>
        </select>
        <select aria-label="Stake" value={stake} onChange={(e) => setStake(e.target.value)} className={SELECT}>
          <option value="">Any stake</option>
          <option value="0-10">Up to $10</option>
          <option value="11-50">$11 – $50</option>
          <option value="51-1000">Over $50</option>
        </select>
      </div>
      <input
        type="search"
        aria-label="Search bets"
        placeholder="Search a team, manager or pick"
        value={text}
        onChange={(e) => setText(e.target.value)}
        className="min-h-10 w-full rounded-lg border border-faint/50 bg-page px-3 text-sm"
      />

      <div className="flex items-center gap-2">
        <select
          aria-label="Group by"
          value={group}
          onChange={(e) => {
            setGroup(e.target.value as Group);
            setDrill(null);
            setAll(false);
          }}
          className={SELECT}
        >
          {GROUPS.map(([value, label]) => (
            <option key={value} value={value}>
              {value === 'bets' ? 'Each bet' : `Group by ${label.toLowerCase()}`}
            </option>
          ))}
        </select>
        <button type="button" onClick={download} disabled={!matching.length} className="min-h-10 shrink-0 rounded-lg bg-raised px-3 text-sm font-bold disabled:opacity-40">
          CSV
        </button>
      </div>

      <div className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-xl bg-card p-3 text-sm tabular-nums" data-ledger-totals>
        <p>
          <span className="text-muted">Bets</span> <b>{matching.length}</b>
        </p>
        <p>
          <span className="text-muted">In</span> <b>{bucks(books?.handle ?? 0)}</b>
        </p>
        <p>
          <span className="text-muted">Open</span> <b>{bucks(books?.open ?? 0)}</b>
        </p>
        <p>
          <span className="text-muted">If all win</span> <b>{bucks(toPay)}</b>
        </p>
        <p className="col-span-2">
          <span className="text-muted">Book</span>{' '}
          <b className={(books?.settled ?? 0) === 0 ? '' : (books?.profit ?? 0) >= 0 ? 'text-in' : 'text-bad'}>
            {(books?.settled ?? 0) === 0 ? 'nothing decided yet' : `${signed(books?.profit ?? 0)} on ${bucks(books?.settled ?? 0)} decided`}
          </b>
        </p>
      </div>
      {filtered && (
        <button type="button" onClick={clear} className="min-h-9 text-sm font-semibold text-accent">
          Clear filters
        </button>
      )}
      {!matching.length && <p className="text-sm text-muted">No bets match.</p>}

      {drill && (
        <p className="flex items-center justify-between gap-3 text-sm">
          <b className="min-w-0 truncate">{drill.key}</b>
          <button type="button" onClick={() => setDrill(null)} className="min-h-9 shrink-0 font-semibold text-accent">
            Back to groups
          </button>
        </p>
      )}

      {!drill && group !== 'bets' && grouped.length > 0 && (
        <table className="w-full text-sm tabular-nums" data-ledger-table>
          <thead>
            <tr className="text-left text-xs text-muted">
              <th className="pb-1 font-medium">{GROUPS.find(([v]) => v === group)?.[1]}</th>
              <th className="pb-1 text-right font-medium">Bets</th>
              <th className="pb-1 text-right font-medium">In</th>
              <th className="pb-1 text-right font-medium">Open</th>
              <th className="pb-1 text-right font-medium">To win</th>
              <th className="pb-1 text-right font-medium">Book</th>
            </tr>
          </thead>
          <tbody>
            {grouped.slice(0, all ? 400 : 25).map((g) => {
              const p = group === 'person' ? personBy.get(teamOf.get(g.key) ?? '') : undefined;
              return (
                <tr key={g.key} className="border-t border-line align-top" data-group={g.key}>
                  <td className="py-1.5 pr-2">
                    <button type="button" onClick={() => setDrill({ by: group, key: g.key })} className="block min-h-8 text-left font-semibold">
                      {group === 'day' ? (g.key === today ? 'Today' : dayWords(g.key)) : g.key}
                    </button>
                    {p && (
                      <span className="block text-xs font-normal text-muted">
                        {p.lastLoginAt ? `In ${agoWords(p.lastLoginAt)}` : 'Never signed in'}
                        {p.sessionBets > 0 && ` · last session ${p.sessionBets} ${p.sessionBets === 1 ? 'bet' : 'bets'}, ${bucks(p.sessionStake)}`}
                      </span>
                    )}
                  </td>
                  <td className="py-1.5 text-right">{g.bets}</td>
                  <td className="py-1.5 text-right">{bucks(g.handle)}</td>
                  <td className="py-1.5 text-right text-muted">{g.open ? bucks(g.open) : '–'}</td>
                  <td className="py-1.5 text-right text-muted">{g.openToWin ? bucks(g.openToWin) : '–'}</td>
                  <td className={`py-1.5 text-right font-bold ${g.settled === 0 ? 'text-muted' : g.profit >= 0 ? 'text-in' : 'text-bad'}`}>
                    {g.settled === 0 ? '–' : signed(g.profit)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {(drill || group === 'bets') && (
        <ul>
          {shown.map((r) => {
            const t = wordsOf(r);
            return (
              <li key={r.bet_id} className="border-t border-line py-2" data-bet-row={r.bet_id}>
                <div className="flex items-start justify-between gap-3">
                  <p className="min-w-0 text-sm">
                    <span className="block font-bold leading-tight">{t.title}</span>
                    <span className="block text-xs text-muted">{t.detail}</span>
                  </p>
                  <p className="shrink-0 text-right text-sm tabular-nums">
                    <span className="block font-bold">{r.free ? 'Free' : bucks(r.stake)}</span>
                    <span className="block text-xs text-muted">at {formatPrice(r.price)}</span>
                  </p>
                </div>
                <p className="mt-0.5 flex items-center justify-between gap-3 text-xs text-muted">
                  <span className="min-w-0 truncate">
                    <b className="text-ink">{r.manager || name(r.team_id)}</b> · {easternTime(r.placed_at)}
                  </span>
                  <span className={`shrink-0 font-bold ${r.net === null ? '' : r.net > 0 ? 'text-in' : r.net < 0 ? 'text-bad' : ''}`}>
                    {r.result === 'open' ? `Open · to win ${bucks(r.to_win)}` : `${RESULT_WORDS[r.result]}${r.net === null ? '' : ` · ${bucks(r.net)}`}`}
                  </span>
                </p>
              </li>
            );
          })}
        </ul>
      )}
      {((drill || group === 'bets' ? list.length : grouped.length) > 25) && (
        <button type="button" onClick={() => setAll(!all)} className="min-h-10 text-sm font-semibold text-accent">
          {all ? 'Show fewer' : `Show all ${drill || group === 'bets' ? list.length : grouped.length}`}
        </button>
      )}
    </div>
  );
}
