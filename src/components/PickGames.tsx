'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { formatChance, formatPoints, formatRecord, ordinal } from '../lib/format';
import { STARTERS } from '../lib/rules';
import type { StandingRow } from '../lib/scenario';
import type { GameModel, Picks, TeamRecord } from '../lib/simulator';
import type { Game, Side } from '../lib/types';
import { Card, Heading, QuietButton, StatusPill, type TeamLookup } from './ui';

function TeamButton({
  teams,
  game,
  side,
  record,
  chance,
  pick,
  onPick,
}: {
  teams: TeamLookup;
  game: Game;
  side: Side;
  record: TeamRecord;
  chance: number;
  pick: Side | undefined;
  onPick: (side: Side | undefined) => void;
}) {
  const teamId = side === 'A' ? game.teamAId : game.teamBId;
  const score = side === 'A' ? game.scoreA : game.scoreB;
  const done = side === 'A' ? game.doneA : game.doneB;
  const final = game.status === 'final';
  const won = final && (side === 'A' ? game.scoreA > game.scoreB : game.scoreB > game.scoreA);
  const selected = pick === side;
  const dimmed = (pick !== undefined && !selected) || (final && !won);
  const sub = selected ? 'text-white/80' : 'text-muted';

  return (
    <button
      type="button"
      disabled={final}
      aria-pressed={final ? undefined : selected}
      onClick={() => onPick(selected ? undefined : side)}
      className={`flex min-h-20 min-w-0 flex-col justify-center rounded-xl border px-3 py-2 text-left ${
        selected ? 'border-accent bg-accent text-white' : 'border-line bg-card'
      } ${dimmed ? 'opacity-55' : ''} ${!final && !selected ? 'hover:border-accent' : ''}`}
    >
      <span className="line-clamp-3 break-words text-sm font-bold leading-tight">
        {selected && '✓ '}
        {teams[teamId].name}
      </span>
      <span className={`mt-1 text-xs ${sub}`}>
        {final ? (
          <b className="text-sm text-ink">
            {formatPoints(score)}
            {won && ' · Won'}
          </b>
        ) : (
          <>
            {formatRecord(record.wins, record.losses, record.ties)} · {formatChance(chance)} to win
          </>
        )}
      </span>
      {game.status === 'live' && (
        <span className={`text-xs font-semibold ${sub}`}>
          Now {formatPoints(score)} · {done ?? 0}/{STARTERS} played
        </span>
      )}
    </button>
  );
}

export function PickGames({
  teams,
  games,
  models,
  records,
  picks,
  myTeamId,
  myRow,
  onPick,
  onFillFavorites,
  onClear,
  standings,
}: {
  teams: TeamLookup;
  games: readonly Game[];
  models: Record<string, GameModel>;
  records: Record<string, TeamRecord>;
  picks: Picks;
  myTeamId: string | null;
  myRow: StandingRow | undefined;
  onPick: (gameId: string, side: Side | undefined) => void;
  onFillFavorites: () => void;
  onClear: () => void;
  standings: ReactNode;
}) {
  const open = games.filter((g) => g.status !== 'final');
  const picked = open.filter((g) => picks[g.id]).length;
  const weeks = [...new Set(games.map((g) => g.week))];
  const [standingsVisible, setStandingsVisible] = useState(false);

  // The mobile summary bar gets out of the way once the table is on screen.
  useEffect(() => {
    const target = document.getElementById('standings');
    if (!target || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setStandingsVisible(entry.isIntersecting), {
      rootMargin: '0px 0px -35% 0px',
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <div className="space-y-4">
        <Card>
          <Heading title="Pick the winners" hint="Tap the team you think wins. The standings update right away." />
          <div className="flex flex-wrap items-center gap-2">
            <QuietButton onClick={onFillFavorites} disabled={picked === open.length}>
              Fill the rest with favorites
            </QuietButton>
            <QuietButton onClick={onClear} disabled={picked === 0}>
              Clear picks
            </QuietButton>
            <span className="ml-auto text-sm text-muted">
              {open.length ? `${picked} of ${open.length} picked` : 'Regular season is final'}
            </span>
          </div>
        </Card>

        {weeks.map((week) => (
          <Card key={week}>
            <Heading title={`Week ${week}`} />
            <ul className="space-y-4">
              {games
                .filter((g) => g.week === week)
                .sort((x, y) => Number(isMine(y, myTeamId)) - Number(isMine(x, myTeamId)))
                .map((game) => (
                  <li key={game.id} data-game={game.id}>
                    {isMine(game, myTeamId) && <p className="mb-1 text-xs font-bold text-accent">Your game</p>}
                    <div className="grid grid-cols-2 gap-2">
                      {(['A', 'B'] as const).map((side) => (
                        <TeamButton
                          key={side}
                          teams={teams}
                          game={game}
                          side={side}
                          record={records[side === 'A' ? game.teamAId : game.teamBId]}
                          chance={side === 'A' ? models[game.id].modelProbA : 1 - models[game.id].modelProbA}
                          pick={game.status === 'final' ? undefined : picks[game.id]}
                          onPick={(next) => onPick(game.id, next)}
                        />
                      ))}
                    </div>
                  </li>
                ))}
            </ul>
          </Card>
        ))}
      </div>

      <div id="standings" className="scroll-mt-4 lg:sticky lg:top-4">
        {standings}
      </div>

      {!standingsVisible && (
        <div className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-30 border-t border-line bg-card px-3 py-2 shadow-[0_-4px_12px_rgb(0_0_0/0.06)] lg:hidden">
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1 text-sm" aria-live="polite">
              {myRow ? (
                <>
                  <b className="block truncate">{teams[myRow.teamId].name}</b>
                  <span className="text-muted">
                    {ordinal(myRow.rank)} · {formatRecord(myRow.wins, myRow.losses, myRow.ties)}{' '}
                    {myRow.status && <StatusPill status={myRow.status} />}
                  </span>
                </>
              ) : (
                <b>
                  {picked} of {open.length} picked
                </b>
              )}
            </div>
            <button
              type="button"
              onClick={() => document.getElementById('standings')?.scrollIntoView({ behavior: 'smooth' })}
              className="min-h-10 shrink-0 rounded-lg bg-accent px-3 text-sm font-bold text-white"
            >
              See standings
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function isMine(game: Game, teamId: string | null): boolean {
  return teamId !== null && (game.teamAId === teamId || game.teamBId === teamId);
}
