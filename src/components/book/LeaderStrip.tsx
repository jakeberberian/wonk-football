'use client';

import type { BookState } from '../../lib/book';
import type { Game } from '../../lib/types';
import type { TeamLookup } from '../ui';
import { bucks } from './parts';
import { Leaders } from './Records';

/** The top three at a glance, opening into the full standings. */
export function LeaderStrip({ state, games, teams }: { state: BookState; games: readonly Game[]; teams: TeamLookup }) {
  const top = [...state.leaderboard].filter((r) => r.placed > 0).sort((a, b) => b.total - a.total).slice(0, 3);
  if (!top.length) return null;
  return (
    <details className="rounded-xl bg-card px-3" data-leader-strip>
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 overflow-x-auto py-2 text-sm">
        <span className="shrink-0 font-bold">Leaders</span>
        {top.map((r, i) => (
          <span key={r.teamId} className="shrink-0 whitespace-nowrap">
            <span className="text-muted">{i + 1}.</span> <b>{teams[r.teamId]?.manager || teams[r.teamId]?.name || r.teamId}</b>{' '}
            <span className="tabular-nums text-muted">{bucks(r.total)}</span>
          </span>
        ))}
        <span className="ml-auto shrink-0 text-xs font-semibold text-accent">All</span>
      </summary>
      <div className="pb-3">
        <Leaders state={state} games={games} teams={teams} />
      </div>
    </details>
  );
}
