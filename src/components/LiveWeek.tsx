'use client';

import { formatChance, formatPoints, formatRecord } from '../lib/format';
import { STARTERS } from '../lib/rules';
import type { ClinchInfo, GameModel, SimulationResult, TeamRecord } from '../lib/simulator';
import type { Game, LiveWeek as LiveWeekData, Side } from '../lib/types';
import { Heading, QuietButton, Section, type TeamLookup } from './ui';

/** "2 on the field, 1 Sunday night". Never names a player. */
export function stillToPlay(left: { live: number; sun: number; mon: number } | undefined, done: number | undefined): string {
  if (!left) {
    const played = Number((done ?? 0).toFixed(1));
    return played >= STARTERS ? 'All starters done' : `${played} of ${STARTERS} starters done`;
  }
  const parts = [
    left.live ? `${left.live} on the field` : '',
    left.sun ? `${left.sun} Sunday night` : '',
    left.mon ? `${left.mon} Monday night` : '',
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : 'Lineup is done';
}

/** The side that is ahead on the scoreboard, or undefined when it is level. */
export function leader(game: Pick<Game, 'scoreA' | 'scoreB'>): Side | undefined {
  return game.scoreA > game.scoreB ? 'A' : game.scoreB > game.scoreA ? 'B' : undefined;
}

function Side_({
  teams,
  teamId,
  record,
  score,
  projected,
  left,
  done,
  align,
}: {
  teams: TeamLookup;
  teamId: string;
  record: TeamRecord;
  score: number;
  projected: number;
  left: { live: number; sun: number; mon: number } | undefined;
  done: number | undefined;
  align: 'left' | 'right';
}) {
  return (
    <div className={`min-w-0 ${align === 'right' ? 'text-right' : ''}`}>
      <p className="line-clamp-2 break-words text-sm font-bold leading-tight">{teams[teamId].name}</p>
      <p className="text-xs text-muted">{formatRecord(record.wins, record.losses, record.ties)}</p>
      <p className="mt-1 text-2xl font-extrabold leading-none tabular-nums">{formatPoints(score)}</p>
      <p className="mt-1 text-xs text-muted tabular-nums">Projected {formatPoints(projected)}</p>
      <p className="mt-0.5 text-xs text-muted">{stillToPlay(left, done)}</p>
    </div>
  );
}

/** What the playoff race looks like for one team in one game. */
function Stakes({
  teams,
  teamId,
  winOdds,
  loseOdds,
  clinch,
  byeOdds,
}: {
  teams: TeamLookup;
  teamId: string;
  winOdds: number | undefined;
  loseOdds: number | undefined;
  clinch: ClinchInfo;
  byeOdds: number | undefined;
}) {
  const name = teams[teamId].name;
  if (clinch.eliminated) return <li>{name}: out of the playoff race.</li>;
  if (clinch.playoffClinched) {
    return (
      <li>
        {name}: in{clinch.byeClinched ? ', with a bye' : byeOdds === undefined ? '' : `. Bye chance ${formatChance(byeOdds)}`}.
      </li>
    );
  }
  if (winOdds === undefined || loseOdds === undefined) return null;
  if (Math.max(winOdds, loseOdds) < 0.01) return <li>{name}: almost no path to the playoffs.</li>;
  if (Math.abs(winOdds - loseOdds) < 0.01) {
    return (
      <li>
        {name}: <b className="text-ink">{formatChance(winOdds)}</b> to make the playoffs, win or lose.
      </li>
    );
  }
  return (
    <li>
      {name}: <b className="text-ink">{formatChance(winOdds)}</b> to make the playoffs with a win,{' '}
      <b className="text-ink">{formatChance(loseOdds)}</b> with a loss.
    </li>
  );
}

export function LiveWeek({
  teams,
  games,
  models,
  records,
  live,
  sim,
  clinch,
  onShowNow,
  onShowProjected,
}: {
  teams: TeamLookup;
  /** Games that are under way. */
  games: readonly Game[];
  models: Record<string, GameModel>;
  records: Record<string, TeamRecord>;
  live: LiveWeekData | undefined;
  sim: SimulationResult | null;
  clinch: Record<string, ClinchInfo>;
  onShowNow: () => void;
  onShowProjected: () => void;
}) {
  if (!games.length) return null;
  const week = games[0].week;
  return (
    <Section>
      <div data-live-week>
        <Heading
          title={`Week ${week} live`}
          hint={
            live
              ? `Scores and lineups as of ${live.asOf}. Win chances and odds below move with every update.`
              : 'Win chances and odds below move with every score update.'
          }
        />
        <div className="mb-3 flex flex-wrap gap-2">
          <QuietButton onClick={onShowNow}>Standings if it ended now</QuietButton>
          <QuietButton onClick={onShowProjected}>Standings if projections hold</QuietButton>
        </div>
        <ul className="space-y-3">
          {games.map((game) => {
            const model = models[game.id];
            const pA = model.modelProbA;
            const swing = sim?.games.find((g) => g.id === game.id);
            const sides = [
              { id: game.teamAId, win: swing?.conditional[game.teamAId]?.playoffIfA, lose: swing?.conditional[game.teamAId]?.playoffIfB },
              { id: game.teamBId, win: swing?.conditional[game.teamBId]?.playoffIfB, lose: swing?.conditional[game.teamBId]?.playoffIfA },
            ];
            // Other teams whose playoff chances hinge on this game.
            const others = swing
              ? Object.entries(swing.conditional)
                  .filter(([id]) => id !== game.teamAId && id !== game.teamBId && !clinch[id].eliminated && !clinch[id].playoffClinched)
                  .map(([id, c]) => ({ id, delta: Math.abs(c.playoffIfA - c.playoffIfB), forA: c.playoffIfA >= c.playoffIfB }))
                  .filter((o) => o.delta >= 0.05)
                  .sort((x, y) => y.delta - x.delta)
                  .slice(0, 3)
              : [];
            const ahead = leader(game);
            return (
              <li key={game.id} data-live-game={game.id} className="rounded-xl bg-card p-3">
                <div className="grid grid-cols-2 gap-4">
                  <Side_
                    teams={teams}
                    teamId={game.teamAId}
                    record={records[game.teamAId]}
                    score={game.scoreA}
                    projected={model.a.expectedFinal}
                    left={game.liveA?.left}
                    done={game.doneA}
                    align="left"
                  />
                  <Side_
                    teams={teams}
                    teamId={game.teamBId}
                    record={records[game.teamBId]}
                    score={game.scoreB}
                    projected={model.b.expectedFinal}
                    left={game.liveB?.left}
                    done={game.doneB}
                    align="right"
                  />
                </div>
                <div className="mt-3" role="img" aria-label={`${teams[game.teamAId].name} ${formatChance(pA)} to win, ${teams[game.teamBId].name} ${formatChance(1 - pA)}`}>
                  <div className="flex h-2 overflow-hidden rounded-full bg-raised">
                    <span className="bg-accent" style={{ width: `${Math.round(pA * 100)}%` }} />
                  </div>
                  <div className="mt-1 flex justify-between text-xs font-semibold tabular-nums">
                    <span className={pA >= 0.5 ? 'text-ink' : 'text-muted'}>{formatChance(pA)} to win</span>
                    <span className={pA < 0.5 ? 'text-ink' : 'text-muted'}>{formatChance(1 - pA)} to win</span>
                  </div>
                </div>
                <ul className="mt-2 space-y-1 border-t border-line pt-2 text-xs text-muted">
                  {ahead === undefined && <li>Level on the scoreboard.</li>}
                  {sides.map((s) => (
                    <Stakes
                      key={s.id}
                      teams={teams}
                      teamId={s.id}
                      winOdds={s.win}
                      loseOdds={s.lose}
                      clinch={clinch[s.id]}
                      byeOdds={sim?.teams[s.id]?.bye}
                    />
                  ))}
                  {others.length > 0 && (
                    <li>
                      Also moves the race for{' '}
                      {others.map((o, i) => (
                        <span key={o.id}>
                          {i > 0 && (i === others.length - 1 ? ' and ' : ', ')}
                          <b className="text-ink">{teams[o.id].name}</b> (needs {teams[o.forA ? game.teamAId : game.teamBId].name})
                        </span>
                      ))}
                      .
                    </li>
                  )}
                </ul>
              </li>
            );
          })}
        </ul>
        <p className="mt-2 text-xs text-muted">
          Projections come from our own player ratings and who has already played. A player whose game hasn’t started
          counts at his usual points, less a chance he doesn’t play.
        </p>
      </div>
    </Section>
  );
}
