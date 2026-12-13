import { Fragment } from 'react';
import { formatOdds, formatPoints, formatRecord, formatWhole } from '../lib/format';
import type { StandingRow, Standings as Table } from '../lib/scenario';
import { BYE_SPOTS, PLAYOFF_SPOTS } from '../lib/rules';
import type { ClinchInfo, SimulationResult } from '../lib/simulator';
import { Heading, oddsTone, Section, StatusPill, type TeamLookup } from './ui';

const COLUMNS = 'grid grid-cols-[1.75rem_minmax(0,1fr)_4.25rem_3.25rem] items-center gap-x-2';

function Cutline({ label, strong }: { label: string; strong?: boolean }) {
  return (
    <div className="flex items-center gap-2 py-1" role="presentation">
      <span className={`h-0 flex-1 border-t ${strong ? 'border-accent' : 'border-dashed border-faint'}`} />
      <span className={`text-xs font-semibold ${strong ? 'text-accent' : 'text-muted'}`}>
        {label}
      </span>
      <span className={`h-0 flex-1 border-t ${strong ? 'border-accent' : 'border-dashed border-faint'}`} />
    </div>
  );
}

function tiebreakText(row: StandingRow, teams: TeamLookup, sim: SimulationResult | null): string {
  const t = row.onPoints!;
  const rival = teams[t.rivalId].name;
  const ahead = row.rank <= (t.line === 'playoff' ? PLAYOFF_SPOTS : BYE_SPOTS);
  const odds = sim ? sim.teams[row.teamId][t.line === 'playoff' ? 'playoff' : 'bye'] : null;
  const what = t.line === 'playoff' ? 'a playoff spot' : 'a bye';
  const lead = `Tied with ${rival} on record. ${ahead ? 'Ahead' : 'Behind'} by about ${formatWhole(t.gap)} points`;
  return odds === null ? `${lead}.` : `${lead}. ${formatOdds(odds)} chance of ${what}.`;
}

export function Standings({
  table,
  teams,
  clinch,
  sim,
  myTeamId,
  note,
}: {
  table: Table;
  teams: TeamLookup;
  clinch: Record<string, ClinchInfo>;
  /** Odds for exactly the scenario shown, or null while they're being worked out. */
  sim: SimulationResult | null;
  myTeamId: string | null;
  /** Replaces the usual line under the heading, e.g. when the live scoreboard set up the picks. */
  note?: string;
}) {
  const { mode, pickedCount } = table;
  const usual =
    pickedCount === 0
      ? mode === 'complete'
        ? 'Final regular season'
        : 'Right now. Top 6 make the playoffs.'
      : mode === 'complete'
        ? 'Every game is picked. This is how it ends.'
        : `With your ${pickedCount} pick${pickedCount === 1 ? '' : 's'}`;
  const hint = note ?? usual;

  return (
    <Section className="-mx-2">
      <div className="px-2">
        <Heading title="Standings" hint={hint} />
      </div>
      <div className={`${COLUMNS} border-b border-line px-2 pb-1.5 text-xs text-muted`}>
        <span>#</span>
        <span>Team</span>
        <span className="text-right">Record</span>
        <span className="text-right">{mode === 'complete' ? 'Result' : 'Odds'}</span>
      </div>
      <ol aria-live="polite">
        {table.rows.map((row) => {
          const c = clinch[row.teamId];
          const mine = row.teamId === myTeamId;
          return (
            <Fragment key={row.teamId}>
              <li data-team={row.teamId} className={`rounded-lg px-2 py-1.5 ${mine ? 'bg-accent-soft' : ''}`}>
                <div className={COLUMNS}>
                  <span className="text-sm font-bold">
                    {row.rank}
                    {row.move !== 0 && (
                      <span
                        className={`block text-[10px] leading-none ${row.move > 0 ? 'text-in' : 'text-bad'}`}
                        aria-label={`${row.move > 0 ? 'up' : 'down'} ${Math.abs(row.move)}`}
                      >
                        {row.move > 0 ? '▲' : '▼'}
                        {Math.abs(row.move)}
                      </span>
                    )}
                  </span>
                  <span className="min-w-0">
                    <span className={`line-clamp-2 break-words text-sm leading-snug ${mine ? 'font-bold' : 'font-semibold'}`}>
                      {teams[row.teamId].name}
                    </span>
                    <span className="block truncate text-xs text-muted">{teams[row.teamId].manager}</span>
                  </span>
                  <span className="text-right tabular-nums">
                    <span className="block text-sm font-semibold">{formatRecord(row.wins, row.losses, row.ties)}</span>
                    <span className="block text-xs text-muted">
                      {table.projectedPoints ? `~${formatWhole(row.points)}` : formatPoints(row.points)}
                    </span>
                  </span>
                  <span className="text-right text-sm font-semibold tabular-nums">
                    {row.status ? (
                      <StatusPill status={row.status} />
                    ) : sim ? (
                      <span className={oddsTone(sim.teams[row.teamId].playoff)}>
                        {formatOdds(sim.teams[row.teamId].playoff, c.playoffClinched, c.eliminated)}
                      </span>
                    ) : (
                      <span className="text-faint">…</span>
                    )}
                  </span>
                </div>
                {row.onPoints && <p className="mt-1 pl-9 text-xs text-muted">{tiebreakText(row, teams, sim)}</p>}
              </li>
              {row.rank === BYE_SPOTS && <Cutline label="First-round byes above" />}
              {row.rank === PLAYOFF_SPOTS && <Cutline label="Playoff line" strong />}
            </Fragment>
          );
        })}
      </ol>
      <p className="mt-3 px-2 text-xs text-muted">
        Record shows total points underneath. Tied records are ordered by points.
        {table.projectedPoints && ' “~” means expected points are included for games not played yet.'}
      </p>
    </Section>
  );
}
