'use client';

import { Fragment, useMemo } from 'react';
import { formatPoints, formatRecord } from '../lib/format';
import { highlights, luckTable } from '../lib/history';
import { CLOSE, researchTable, type ResearchRow } from '../lib/research';
import type { Game, LeagueData } from '../lib/types';
import type { ResearchView } from '../lib/viewState';
import { Heading, Section, Segmented, Versus, type TeamLookup } from './ui';

const TABLE = 'w-full table-fixed text-sm [&_tr>*:first-child]:pl-2 [&_tr>*:last-child]:pr-2';
const HEAD = 'border-b border-line text-left text-xs text-muted';

/** A count that can end in a half, for ties. */
const count = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const signed = (n: number, digits = 1) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(digits)}`;
const tone = (n: number, edge = 0.05) => (n >= edge ? 'text-in' : n <= -edge ? 'text-bad' : '');

function Name({ row, teams }: { row: ResearchRow; teams: TeamLookup }) {
  return <span className="block font-semibold">{teams[row.teamId].name}</span>;
}

function Power({ rows, teams, myTeamId }: { rows: ResearchRow[]; teams: TeamLookup; myTeamId: string | null }) {
  const sos = [...rows].sort((a, b) => b.opponentAverage - a.opponentAverage);
  const rank = (id: string) => sos.findIndex((r) => r.teamId === id) + 1;
  return (
    <Section>
      <Heading
        title="Power rankings"
        hint="Season scoring average and the last four weeks, weighted 60/40. Strength of schedule is the average score of the teams you faced; rank 1 is the hardest."
      />
      <table className={TABLE}>
        <thead>
          <tr className={HEAD}>
            <th className="w-7 pb-1.5 font-medium">#</th>
            <th className="pb-1.5 font-medium">Team</th>
            <th className="w-14 pb-1.5 text-right font-medium">Avg</th>
            <th className="w-16 pb-1.5 text-right font-medium">Last 4</th>
            <th className="w-16 pb-1.5 text-right font-medium">Schedule</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.teamId} className={`border-t border-line ${r.teamId === myTeamId ? 'bg-accent-soft' : ''}`}>
              <td className="py-1.5 text-muted tabular-nums">{i + 1}</td>
              <td className="py-1.5 pr-2">
                <Name row={r} teams={teams} />
                <span className="text-xs text-muted">{formatRecord(r.wins, r.losses)}</span>
              </td>
              <td className="py-1.5 text-right tabular-nums">{r.average.toFixed(1)}</td>
              <td className={`py-1.5 text-right font-semibold tabular-nums ${tone(r.recent - r.average, 3)}`}>{r.recent.toFixed(1)}</td>
              <td className="py-1.5 text-right tabular-nums text-muted">
                {r.opponentAverage.toFixed(1)} <span className="text-xs">#{rank(r.teamId)}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  );
}

function Luck({ rows, data, teams, myTeamId, exponent }: { rows: ResearchRow[]; data: LeagueData; teams: TeamLookup; myTeamId: string | null; exponent: number }) {
  const luck = luckTable(data.teams, data.games);
  const byTeam = new Map(rows.map((r) => [r.teamId, r]));
  const pyth = [...rows].sort((a, b) => b.pythagoreanWins - a.pythagoreanWins || b.pointsFor - a.pointsFor);
  return (
    <>
      <Section>
        <Heading
          title="Who’s been lucky?"
          hint="“All-play” is your record if you played all 11 other teams every week. Luck is wins above what that earns. The median record counts a win whenever you beat the league’s middle score."
        />
        <table className={TABLE}>
          <thead>
            <tr className={HEAD}>
              <th className="pb-1.5 font-medium">Team</th>
              <th className="w-12 pb-1.5 text-right font-medium">W-L</th>
              <th className="w-16 pb-1.5 text-right font-medium">All-play</th>
              <th className="w-14 pb-1.5 text-right font-medium">Median</th>
              <th className="w-11 pb-1.5 text-right font-medium">Luck</th>
            </tr>
          </thead>
          <tbody>
            {luck.map((r) => {
              const extra = byTeam.get(r.teamId);
              return (
                <tr key={r.teamId} className={`border-t border-line ${r.teamId === myTeamId ? 'bg-accent-soft' : ''}`}>
                  <td className="py-1.5 pr-2">
                    <span className="block font-semibold">{teams[r.teamId].name}</span>
                    <span className="text-xs text-muted">{r.average.toFixed(1)} per week</span>
                  </td>
                  <td className="py-1.5 text-right tabular-nums">{formatRecord(r.wins, r.losses)}</td>
                  <td className="py-1.5 text-right tabular-nums">{formatRecord(r.allPlayWins, r.allPlayLosses)}</td>
                  <td className="py-1.5 text-right tabular-nums">{extra ? `${count(extra.medianWins)}-${count(extra.medianLosses)}` : '–'}</td>
                  <td className={`py-1.5 text-right font-bold tabular-nums ${tone(r.luck)}`}>{signed(r.luck)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Section>

      <Section className="border-t border-line pt-6">
        <Heading
          title="Pythagorean record"
          hint={`The record your points scored and allowed point to, using exponent ${exponent} fitted to this league’s scoring. Over 14 games it is noisy: read it as a lean, not a verdict. Green means more wins than the points earn.`}
        />
        <table className={TABLE}>
          <thead>
            <tr className={HEAD}>
              <th className="pb-1.5 font-medium">Team</th>
              <th className="w-14 pb-1.5 text-right font-medium">Points</th>
              <th className="w-16 pb-1.5 text-right font-medium">Pyth W-L</th>
              <th className="w-11 pb-1.5 text-right font-medium">Real</th>
              <th className="w-11 pb-1.5 text-right font-medium">Gap</th>
            </tr>
          </thead>
          <tbody>
            {pyth.map((r) => (
              <tr key={r.teamId} className={`border-t border-line ${r.teamId === myTeamId ? 'bg-accent-soft' : ''}`}>
                <td className="py-1.5 pr-2">
                  <Name row={r} teams={teams} />
                  <span className="text-xs text-muted">
                    {r.pointsFor.toFixed(0)} for, {r.pointsAgainst.toFixed(0)} against
                  </span>
                </td>
                <td className="py-1.5 text-right tabular-nums text-muted">{signed(r.pointsFor - r.pointsAgainst, 0)}</td>
                <td className="py-1.5 text-right tabular-nums">
                  {r.pythagoreanWins.toFixed(1)}-{r.pythagoreanLosses.toFixed(1)}
                </td>
                <td className="py-1.5 text-right tabular-nums">{count(r.wins)}</td>
                <td className={`py-1.5 text-right font-bold tabular-nums ${tone(r.gap, 0.25)}`}>{signed(r.gap)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
    </>
  );
}

function Scoring({ rows, teams, myTeamId }: { rows: ResearchRow[]; teams: TeamLookup; myTeamId: string | null }) {
  const byAverage = [...rows].sort((a, b) => b.average - a.average);
  return (
    <Section>
      <Heading
        title="Boom or steady?"
        hint={`Spread is how far a team’s weekly score usually strays from its average: low is steady, high is boom or bust. Close games are decided by fewer than ${CLOSE} points.`}
      />
      <table className={TABLE}>
        <thead>
          <tr className={HEAD}>
            <th className="pb-1.5 font-medium">Team</th>
            <th className="w-12 pb-1.5 text-right font-medium">Spread</th>
            <th className="w-12 pb-1.5 text-right font-medium">High</th>
            <th className="w-12 pb-1.5 text-right font-medium">Low</th>
            <th className="w-14 pb-1.5 text-right font-medium">Close</th>
          </tr>
        </thead>
        <tbody>
          {byAverage.map((r) => (
            <tr key={r.teamId} className={`border-t border-line ${r.teamId === myTeamId ? 'bg-accent-soft' : ''}`}>
              <td className="py-1.5 pr-2">
                <Name row={r} teams={teams} />
                <span className="text-xs text-muted">{r.average.toFixed(1)} per week</span>
              </td>
              <td className="py-1.5 text-right tabular-nums">{r.spread.toFixed(1)}</td>
              <td className="py-1.5 text-right tabular-nums text-in">{r.high.toFixed(0)}</td>
              <td className="py-1.5 text-right tabular-nums text-bad">{r.low.toFixed(0)}</td>
              <td className="py-1.5 text-right tabular-nums">{formatRecord(r.closeWins, r.closeLosses)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  );
}

function Results({ data, teams, chosenWeek, onWeek }: { data: LeagueData; teams: TeamLookup; chosenWeek: number | null; onWeek: (week: number) => void }) {
  const finals = data.games.filter((g) => g.status === 'final');
  const weeks = [...new Set(finals.map((g) => g.week))].sort((a, b) => b - a);
  const week = chosenWeek !== null && weeks.includes(chosenWeek) ? chosenWeek : weeks[0];
  /** Winner on the left. */
  const line = (g: Game) =>
    [
      { id: g.teamAId, score: g.scoreA, won: g.scoreA > g.scoreB },
      { id: g.teamBId, score: g.scoreB, won: g.scoreB > g.scoreA },
    ].sort((x, y) => y.score - x.score);
  return (
    <>
      <Section>
        <Heading title="Season highlights" />
        <dl className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
          {highlights(data.games).map((h) => (
            <div key={h.label} className="border-t border-line py-2">
              <dt className="text-xs text-muted">
                {h.label} · Week {h.week}
              </dt>
              <dd className="text-sm">
                <b className={h.label.startsWith('Lowest') ? 'text-bad' : 'text-in'}>{formatPoints(h.value)}</b> {teams[h.teamId].name}
              </dd>
            </div>
          ))}
        </dl>
      </Section>
      {weeks.length > 0 && (
        <Section className="border-t border-line pt-6">
          <Heading
            title="Results"
            action={
              <label>
                <span className="sr-only">Week</span>
                <select value={week} onChange={(e) => onWeek(Number(e.target.value))} className="min-h-9 rounded-lg bg-raised px-2 text-sm font-semibold">
                  {weeks.map((w) => (
                    <option key={w} value={w}>
                      Week {w}
                    </option>
                  ))}
                </select>
              </label>
            }
          />
          <ul className="space-y-2">
            {finals
              .filter((g) => g.week === week)
              .map((g) => (
                <li key={g.id} className="grid grid-cols-[minmax(0,1fr)_2rem_minmax(0,1fr)] items-center gap-1 rounded-xl bg-card">
                  {line(g).map((side, i) => (
                    <Fragment key={side.id}>
                      {i === 1 && <Versus />}
                      <p className={`flex min-w-0 flex-col px-3 py-2.5 ${i ? 'items-end text-right' : 'items-start'} ${side.won ? '' : 'text-muted'}`}>
                        <span className={`line-clamp-3 break-words text-sm leading-tight ${side.won ? 'font-bold' : ''}`}>{teams[side.id].name}</span>
                        <span className={`mt-1 text-lg tabular-nums ${side.won ? 'font-extrabold text-in' : ''}`}>{formatPoints(side.score)}</span>
                      </p>
                    </Fragment>
                  ))}
                </li>
              ))}
          </ul>
        </Section>
      )}
    </>
  );
}

/** Season analytics from the final scores: power, luck, Pythagorean record, scoring, and results. */
export function Research({
  data,
  teams,
  myTeamId,
  view,
  onView,
  resultsWeek,
  onResultsWeek,
}: {
  data: LeagueData;
  teams: TeamLookup;
  myTeamId: string | null;
  view: ResearchView;
  onView: (next: ResearchView) => void;
  resultsWeek: number | null;
  onResultsWeek: (week: number) => void;
}) {
  const research = useMemo(() => researchTable(data.teams, data.games), [data.teams, data.games]);
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Segmented
        label="Research section"
        value={view}
        onChange={onView}
        options={[
          { value: 'power', label: 'Power' },
          { value: 'luck', label: 'Luck' },
          { value: 'scoring', label: 'Scoring' },
          { value: 'results', label: 'Results' },
        ]}
      />
      {research.weeks === 0 && view !== 'results' ? (
        <p className="rounded-xl bg-card p-4 text-sm">Nothing to analyze until a week is final.</p>
      ) : (
        <>
          {view === 'power' && <Power rows={research.rows} teams={teams} myTeamId={myTeamId} />}
          {view === 'luck' && <Luck rows={research.rows} data={data} teams={teams} myTeamId={myTeamId} exponent={research.exponent} />}
          {view === 'scoring' && <Scoring rows={research.rows} teams={teams} myTeamId={myTeamId} />}
        </>
      )}
      {view === 'results' && <Results data={data} teams={teams} chosenWeek={resultsWeek} onWeek={onResultsWeek} />}
      <p className="text-xs text-muted">Regular season only, from final scores.</p>
    </div>
  );
}
