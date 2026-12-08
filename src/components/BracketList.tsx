'use client';

import { useMemo, useState } from 'react';
import { formatRecord, formatWhole } from '../lib/format';
import type { PathAnalysis, PathBracket } from '../lib/scenario';
import type { Picks } from '../lib/simulator';
import type { Game, Side } from '../lib/types';
import { Heading, Segmented, Section, type TeamLookup } from './ui';

type Filter = 'all' | 'in' | 'points';
const PAGE = 100;

const sideOf = (mask: number, i: number): Side => ((mask >> i) & 1 ? 'B' : 'A');

/** Every full set of results that keeps a team alive, to browse and try on. */
export function BracketList({
  analysis,
  teams,
  games,
  teamId,
  onTry,
  onBet,
}: {
  analysis: PathAnalysis;
  teams: TeamLookup;
  games: readonly Game[];
  teamId: string;
  onTry: (picks: Picks) => void;
  onBet?: (picks: Picks) => void;
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const [shown, setShown] = useState(PAGE);
  const [openMask, setOpenMask] = useState<number | null>(null);
  const byId = useMemo(() => new Map(games.map((g) => [g.id, g])), [games]);
  const rows = useMemo(
    () => (filter === 'all' ? analysis.brackets : analysis.brackets.filter((b) => b.verdict === filter)),
    [analysis, filter],
  );
  const alive = analysis.inCount + analysis.pointsCount;
  const listed = Math.min(rows.length, shown);
  const capped = analysis.brackets.length < alive;

  const picksFor = (b: PathBracket): Picks => {
    const picks: Picks = {};
    analysis.gameIds.forEach((id, i) => {
      picks[id] = sideOf(b.mask, i);
    });
    return picks;
  };

  return (
    <Section className="border-t border-line pt-6">
      <Heading
        title="Every way it can go"
        hint={`${formatWhole(analysis.total)} possible sets of results. Most likely first.`}
      />
      <dl className="mb-4 grid grid-cols-3 gap-2 text-center" data-bracket-counts>
        <div>
          <dd className="text-2xl font-extrabold tabular-nums text-in">{formatWhole(analysis.inCount)}</dd>
          <dt className="text-xs text-muted">in on record alone</dt>
        </div>
        <div>
          <dd className="text-2xl font-extrabold tabular-nums text-bye">{formatWhole(analysis.pointsCount)}</dd>
          <dt className="text-xs text-muted">close on points</dt>
        </div>
        <div>
          <dd className="text-2xl font-extrabold tabular-nums text-bad">
            {formatWhole(analysis.total - alive)}
          </dd>
          <dt className="text-xs text-muted">out</dt>
        </div>
      </dl>
      <p className="mb-3 text-sm text-muted">
        <b className="text-ink">{formatWhole(alive)}</b> of {formatWhole(analysis.total)} get you in or leave a real
        shot. In the close ones you tie other teams on record and total points settle it. Anything too far back on
        points counts as out.
      </p>
      {alive === 0 ? (
        <p className="text-sm">No set of results gets you in.</p>
      ) : (
        <>
          <Segmented
            label="Show"
            compact
            value={filter}
            onChange={(next) => {
              setFilter(next);
              setShown(PAGE);
              setOpenMask(null);
            }}
            options={[
              { value: 'all', label: 'All' },
              { value: 'in', label: 'In' },
              { value: 'points', label: 'Points decide' },
            ]}
          />
          <ul
            className="mt-3 max-h-[28rem] divide-y divide-line overflow-y-auto overscroll-contain rounded-xl bg-card"
            data-bracket-list
            tabIndex={0}
            aria-label="Sets of results that keep you alive"
          >
            {rows.slice(0, listed).map((b) => {
              const open = openMask === b.mask;
              const own: string[] = [];
              const others: string[] = [];
              const winners: string[] = [];
              analysis.gameIds.forEach((id, i) => {
                const g = byId.get(id)!;
                const side = sideOf(b.mask, i);
                const winner = side === 'A' ? g.teamAId : g.teamBId;
                const loser = side === 'A' ? g.teamBId : g.teamAId;
                if (winner === teamId) own.push(`Wk ${g.week}: beat ${teams[loser].name}`);
                else if (loser === teamId) own.push(`Wk ${g.week}: lose to ${teams[winner].name}`);
                else {
                  winners.push(teams[winner].name);
                  if (open) others.push(`Wk ${g.week}: ${teams[winner].name} beats ${teams[loser].name}`);
                }
              });
              return (
                <li key={b.mask} data-bracket={b.mask}>
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => setOpenMask(open ? null : b.mask)}
                    className="flex min-h-14 w-full items-start gap-3 px-3 py-2.5 text-left hover:bg-raised"
                  >
                    <span
                      className={`mt-0.5 shrink-0 rounded-full px-2.5 py-0.5 text-xs font-bold ${
                        b.verdict === 'in' ? 'bg-in-soft text-in' : 'bg-bye-soft text-bye'
                      }`}
                    >
                      {b.verdict === 'in' ? 'In' : 'Points'}
                    </span>
                    <span className="min-w-0 flex-1">
                      <b className="block text-sm">Finish {formatRecord(b.wins, b.losses)}</b>
                      <span className="block text-sm text-muted">{own.join(' · ')}</span>
                      {!open && (
                        <span className="mt-0.5 line-clamp-2 block text-xs text-faint">
                          Also: {winners.join(', ')} win
                        </span>
                      )}
                    </span>
                  </button>
                  {open && (
                    <div className="space-y-3 bg-raised px-3 py-3">
                      <p className="text-sm">
                        {b.verdict === 'in'
                          ? 'You’re in on record alone, so points don’t matter.'
                          : b.gap > 0
                            ? `You’d tie on record and need to make up about ${formatWhole(b.gap)} points on the team you have to pass.`
                            : 'You’d tie on record and you’re projected ahead on points, but it isn’t locked.'}
                      </p>
                      <ul className="space-y-0.5 text-sm text-muted">
                        {others.map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                      </ul>
                      <button
                        type="button"
                        onClick={() => onTry(picksFor(b))}
                        className="min-h-11 w-full rounded-full bg-accent px-4 text-sm font-bold text-page"
                      >
                        Try it on the Picks page
                      </button>
                      {onBet && (
                        <button
                          type="button"
                          data-bet-outcome
                          onClick={() => onBet(picksFor(b))}
                          className="mt-2 min-h-11 w-full rounded-full border border-accent px-4 text-sm font-bold text-accent"
                        >
                          Bet this outcome as a parlay
                        </button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
            {listed < rows.length && (
              <li className="p-2">
                <button
                  type="button"
                  onClick={() => setShown(shown + PAGE)}
                  className="min-h-11 w-full rounded-full bg-raised px-4 text-sm font-bold"
                >
                  Show {Math.min(PAGE, rows.length - listed)} more
                </button>
              </li>
            )}
          </ul>
          {capped && (
            <p className="mt-2 text-xs text-muted">
              Showing the {formatWhole(analysis.brackets.length)} most likely of {formatWhole(alive)}.
            </p>
          )}
        </>
      )}
    </Section>
  );
}
