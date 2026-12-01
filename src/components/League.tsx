'use client';

import { Fragment } from 'react';
import { formatMoney, formatOdds, formatPoints, formatRecord } from '../lib/format';
import { highlights, luckTable } from '../lib/history';
import { ENTRY_FEE, PAYOUTS, PUNISHMENT, TEAM_COUNT } from '../lib/rules';
import type { ClinchInfo, SimulationResult } from '../lib/simulator';
import type { Game, LeagueData } from '../lib/types';
import type { LeagueView } from '../lib/viewState';
import { Trades } from './Trades';
import { Heading, Section, Segmented, Versus, type TeamLookup } from './ui';

function Money({
  sim,
  clinch,
  teams,
  myTeamId,
}: {
  sim: SimulationResult | null;
  clinch: Record<string, ClinchInfo>;
  teams: TeamLookup;
  myTeamId: string | null;
}) {
  const rows = sim
    ? Object.entries(sim.teams).sort(([, a], [, b]) => b.expectedPayout - a.expectedPayout || a.lastPlace - b.lastPlace)
    : [];
  return (
    <>
      <Section>
        <Heading title={`$${ENTRY_FEE * TEAM_COUNT} pot`} hint={`$${ENTRY_FEE} entry × ${TEAM_COUNT} teams`} />
        <dl>
          {[
            ['Champion', PAYOUTS[1]],
            ['2nd place', PAYOUTS[2]],
            ['3rd place', PAYOUTS[3]],
            ['Consolation winner', PAYOUTS[7]],
          ].map(([label, prize]) => (
            <div key={label} className="flex items-baseline justify-between gap-4 border-t border-line py-2">
              <dt className="text-sm text-muted">{label}</dt>
              <dd className="text-xl font-extrabold tabular-nums">${prize}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-sm">
          Loser of the 11th place game does the <b>{PUNISHMENT.toLowerCase()}</b>.
        </p>
      </Section>
      <Section className="border-t border-line pt-6">
        <Heading title="Money outlook" hint={`Average winnings across every simulated finish. Green beats the $${ENTRY_FEE} entry, red doesn’t.`} />
        <table className="w-full table-fixed text-sm [&_tr>*:first-child]:pl-2 [&_tr>*:last-child]:pr-2">
          <thead>
            <tr className="border-b border-line text-left text-xs text-muted">
              <th className="pb-1.5 font-medium">Team</th>
              <th className="w-20 pb-1.5 text-right font-medium">Expected</th>
              <th className="w-20 pb-1.5 text-right font-medium">The mile</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([id, odds]) => (
              <tr key={id} className={`border-t border-line ${id === myTeamId ? 'bg-accent-soft' : ''}`}>
                <td className="py-2 pr-2 font-semibold">{teams[id].name}</td>
                <td
                  className={`py-2 text-right font-bold tabular-nums ${odds.expectedPayout >= ENTRY_FEE ? 'text-in' : 'text-bad'}`}
                >
                  {formatMoney(odds.expectedPayout)}
                </td>
                <td className="py-2 text-right tabular-nums text-muted">
                  {formatOdds(odds.lastPlace, false, clinch[id].playoffClinched)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!sim && <p className="py-3 text-sm text-muted">Running the numbers…</p>}
      </Section>
    </>
  );
}

function Season({
  data,
  teams,
  myTeamId,
  chosenWeek,
  onWeek,
}: {
  data: LeagueData;
  teams: TeamLookup;
  myTeamId: string | null;
  chosenWeek: number | null;
  onWeek: (week: number) => void;
}) {
  const finals = data.games.filter((g) => g.status === 'final');
  const weeks = [...new Set(finals.map((g) => g.week))].sort((a, b) => b - a);
  const week = chosenWeek !== null && weeks.includes(chosenWeek) ? chosenWeek : weeks[0];
  const rows = luckTable(data.teams, data.games);
  /** Winner on the left. */
  const line = (g: Game) =>
    [
      { id: g.teamAId, score: g.scoreA, won: g.scoreA > g.scoreB },
      { id: g.teamBId, score: g.scoreB, won: g.scoreB > g.scoreA },
    ].sort((x, y) => y.score - x.score);

  return (
    <>
      <Section>
        <Heading
          title="Who’s been lucky?"
          hint="“All-play” is your record if you played all 11 other teams every week. Luck is wins above what that earns: green is lucky, red is unlucky."
        />
        <table className="w-full table-fixed text-sm [&_tr>*:first-child]:pl-2 [&_tr>*:last-child]:pr-2">
          <thead>
            <tr className="border-b border-line text-left text-xs text-muted">
              <th className="pb-1.5 font-medium">Team</th>
              <th className="w-12 pb-1.5 text-right font-medium">W-L</th>
              <th className="w-16 pb-1.5 text-right font-medium">All-play</th>
              <th className="w-12 pb-1.5 text-right font-medium">Luck</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.teamId} className={`border-t border-line ${r.teamId === myTeamId ? 'bg-accent-soft' : ''}`}>
                <td className="py-1.5 pr-2">
                  <span className="block font-semibold">{teams[r.teamId].name}</span>
                  <span className="text-xs text-muted">{r.average.toFixed(1)} per week</span>
                </td>
                <td className="py-1.5 text-right tabular-nums">{formatRecord(r.wins, r.losses)}</td>
                <td className="py-1.5 text-right tabular-nums">{formatRecord(r.allPlayWins, r.allPlayLosses)}</td>
                <td
                  className={`py-1.5 text-right font-bold tabular-nums ${
                    r.luck >= 0.05 ? 'text-in' : r.luck <= -0.05 ? 'text-bad' : ''
                  }`}
                >
                  {r.luck > 0 ? '+' : r.luck < 0 ? '−' : ''}
                  {Math.abs(r.luck).toFixed(1)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section className="border-t border-line pt-6">
        <Heading title="Season highlights" />
        <dl className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
          {highlights(data.games).map((h) => (
            <div key={h.label} className="border-t border-line py-2">
              <dt className="text-xs text-muted">
                {h.label} · Week {h.week}
              </dt>
              <dd className="text-sm">
                <b className={h.label.startsWith('Lowest') ? 'text-bad' : 'text-in'}>{formatPoints(h.value)}</b>{' '}
                {teams[h.teamId].name}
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
                <select
                  value={week}
                  onChange={(e) => onWeek(Number(e.target.value))}
                  className="min-h-9 rounded-lg bg-raised px-2 text-sm font-semibold"
                >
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
                <li
                  key={g.id}
                  className="grid grid-cols-[minmax(0,1fr)_2rem_minmax(0,1fr)] items-center gap-1 rounded-xl bg-card"
                >
                  {line(g).map((side, i) => (
                    <Fragment key={side.id}>
                      {i === 1 && <Versus />}
                      <p
                        className={`flex min-w-0 flex-col px-3 py-2.5 ${i ? 'items-end text-right' : 'items-start'} ${
                          side.won ? '' : 'text-muted'
                        }`}
                      >
                        <span className={`line-clamp-3 break-words text-sm leading-tight ${side.won ? 'font-bold' : ''}`}>
                          {teams[side.id].name}
                        </span>
                        <span className={`mt-1 text-lg tabular-nums ${side.won ? 'font-extrabold text-in' : ''}`}>
                          {formatPoints(side.score)}
                        </span>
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

export function League({
  data,
  teams,
  sim,
  clinch,
  myTeamId,
  view,
  onView,
  resultsWeek,
  onResultsWeek,
}: {
  data: LeagueData;
  teams: TeamLookup;
  sim: SimulationResult | null;
  clinch: Record<string, ClinchInfo>;
  myTeamId: string | null;
  view: LeagueView;
  onView: (next: LeagueView) => void;
  resultsWeek: number | null;
  onResultsWeek: (week: number) => void;
}) {
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Segmented
        label="League section"
        value={view}
        onChange={onView}
        options={[
          { value: 'money', label: 'Money' },
          { value: 'season', label: 'Season' },
          { value: 'trades', label: 'Trades' },
        ]}
      />
      {view === 'money' && <Money sim={sim} clinch={clinch} teams={teams} myTeamId={myTeamId} />}
      {view === 'season' && (
        <Season data={data} teams={teams} myTeamId={myTeamId} chosenWeek={resultsWeek} onWeek={onResultsWeek} />
      )}
      {view === 'trades' && <Trades trades={data.trades} teams={teams} />}
    </div>
  );
}
