'use client';

import { useState } from 'react';
import { formatDate, formatMoney, formatOdds, formatPoints, formatRecord } from '../lib/format';
import { highlights, luckTable } from '../lib/history';
import { ENTRY_FEE, LEAGUE_SETTINGS, PAYOUTS, PUNISHMENT, SCORING, TEAM_COUNT } from '../lib/rules';
import type { ClinchInfo, SimulationResult } from '../lib/simulator';
import type { Game, LeagueData } from '../lib/types';
import { Card, Heading, Segmented, type TeamLookup } from './ui';

type View = 'money' | 'season' | 'trades' | 'rules';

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
      <Card>
        <Heading title={`$${ENTRY_FEE * TEAM_COUNT} pot`} hint={`$${ENTRY_FEE} entry × ${TEAM_COUNT} teams`} />
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            ['Champion', PAYOUTS[1]],
            ['2nd place', PAYOUTS[2]],
            ['3rd place', PAYOUTS[3]],
            ['Consolation winner', PAYOUTS[7]],
          ].map(([label, prize]) => (
            <div key={label} className="rounded-xl bg-out-soft px-3 py-2">
              <dd className="text-xl font-extrabold">${prize}</dd>
              <dt className="text-xs text-muted">{label}</dt>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-sm">
          Loser of the 11th place game does the <b>{PUNISHMENT.toLowerCase()}</b>.
        </p>
      </Card>
      <Card>
        <Heading title="Money outlook" hint="Average winnings across every simulated finish." />
        <table className="w-full table-fixed text-sm">
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-wide text-muted">
              <th className="pb-1 font-semibold">Team</th>
              <th className="w-20 pb-1 text-right font-semibold">Expected</th>
              <th className="w-20 pb-1 text-right font-semibold">The mile</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([id, odds]) => (
              <tr key={id} className={`border-t border-line ${id === myTeamId ? 'bg-accent-soft' : ''}`}>
                <td className="py-2 pr-2 font-semibold">{teams[id].name}</td>
                <td className="py-2 text-right font-bold tabular-nums">{formatMoney(odds.expectedPayout)}</td>
                <td className="py-2 text-right tabular-nums text-muted">
                  {formatOdds(odds.lastPlace, false, clinch[id].playoffClinched)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!sim && <p className="py-3 text-sm text-muted">Running the numbers…</p>}
      </Card>
    </>
  );
}

function Season({ data, teams, myTeamId }: { data: LeagueData; teams: TeamLookup; myTeamId: string | null }) {
  const finals = data.games.filter((g) => g.status === 'final');
  const weeks = [...new Set(finals.map((g) => g.week))].sort((a, b) => b - a);
  const [week, setWeek] = useState(weeks[0]);
  const rows = luckTable(data.teams, data.games);
  const line = (g: Game) =>
    [
      { id: g.teamAId, score: g.scoreA, won: g.scoreA > g.scoreB },
      { id: g.teamBId, score: g.scoreB, won: g.scoreB > g.scoreA },
    ].sort((x, y) => y.score - x.score);

  return (
    <>
      <Card>
        <Heading
          title="Who’s been lucky?"
          hint="“All-play” is your record if you played all 11 other teams every week. Luck is wins above what that earns."
        />
        <table className="w-full table-fixed text-sm">
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-wide text-muted">
              <th className="pb-1 font-semibold">Team</th>
              <th className="w-12 pb-1 text-right font-semibold">W-L</th>
              <th className="w-16 pb-1 text-right font-semibold">All-play</th>
              <th className="w-12 pb-1 text-right font-semibold">Luck</th>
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
                <td className="py-1.5 text-right font-bold tabular-nums">
                  {r.luck > 0 ? '+' : r.luck < 0 ? '−' : ''}
                  {Math.abs(r.luck).toFixed(1)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Card>
        <Heading title="Season highlights" />
        <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {highlights(data.games).map((h) => (
            <div key={h.label} className="rounded-xl bg-out-soft px-3 py-2">
              <dt className="text-xs text-muted">
                {h.label} · Week {h.week}
              </dt>
              <dd className="text-sm">
                <b>{formatPoints(h.value)}</b> {teams[h.teamId].name}
              </dd>
            </div>
          ))}
        </dl>
      </Card>

      {weeks.length > 0 && (
        <Card>
          <Heading
            title="Results"
            action={
              <label>
                <span className="sr-only">Week</span>
                <select
                  value={week}
                  onChange={(e) => setWeek(Number(e.target.value))}
                  className="min-h-9 rounded-lg border border-line bg-card px-2 text-sm font-semibold"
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
          <ul>
            {finals
              .filter((g) => g.week === week)
              .map((g) => (
                <li key={g.id} className="border-t border-line py-2">
                  {line(g).map((side) => (
                    <p key={side.id} className={`flex justify-between gap-3 text-sm ${side.won ? 'font-bold' : 'text-muted'}`}>
                      <span>{teams[side.id].name}</span>
                      <span className="tabular-nums">{formatPoints(side.score)}</span>
                    </p>
                  ))}
                </li>
              ))}
          </ul>
        </Card>
      )}
    </>
  );
}

function Trades({ data, teams }: { data: LeagueData; teams: TeamLookup }) {
  const trades = [...data.trades].sort((a, b) => b.date.localeCompare(a.date));
  return (
    <Card>
      <Heading title="Trade log" />
      {!trades.length && <p className="text-sm text-muted">No trades yet.</p>}
      <ul>
        {trades.map((trade) => (
          <li key={trade.id} className="border-t border-line py-3">
            <p className="mb-2 flex items-center gap-2 text-xs font-semibold text-muted">
              {formatDate(trade.date)}
              {trade.status === 'vetoed' && <span className="rounded-full bg-out-soft px-2 py-0.5 text-out">Vetoed</span>}
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {trade.sides.map((side) => (
                <div key={side.teamId}>
                  <p className="text-sm font-bold">
                    {teams[side.teamId]?.name} {trade.status === 'vetoed' ? 'would have received' : 'received'}
                  </p>
                  <ul className={`text-sm ${trade.status === 'vetoed' ? 'text-muted line-through' : ''}`}>
                    {side.receives.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Rules() {
  return (
    <>
      <Card>
        <Heading title="How the odds work" />
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li>Only real scores from this season are used. No Yahoo projections.</li>
          <li>Each team’s strength is its scoring average, pulled partway toward the league average.</li>
          <li>The season, playoffs and consolation bracket are played out 15,000 times.</li>
          <li>Injuries, byes and lineup changes aren’t known to the model.</li>
          <li>While games are live, points scored count in full and the rest of the lineup is still estimated.</li>
        </ul>
      </Card>
      <Card>
        <Heading title="League settings" />
        <dl>
          {LEAGUE_SETTINGS.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-4 border-t border-line py-2 text-sm">
              <dt className="text-muted">{label}</dt>
              <dd className="text-right font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
      </Card>
      <Card>
        <Heading title="Scoring" />
        {SCORING.map((section) => (
          <details key={section.group} className="border-t border-line py-1">
            <summary className="min-h-10 py-2 text-sm font-bold">{section.group}</summary>
            <dl className="pb-2">
              {section.items.map(([label, value]) => (
                <div key={label} className="flex justify-between gap-4 py-1 text-sm">
                  <dt className="text-muted">{label}</dt>
                  <dd className="font-semibold tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
          </details>
        ))}
      </Card>
    </>
  );
}

export function League({
  data,
  teams,
  sim,
  clinch,
  myTeamId,
}: {
  data: LeagueData;
  teams: TeamLookup;
  sim: SimulationResult | null;
  clinch: Record<string, ClinchInfo>;
  myTeamId: string | null;
}) {
  const [view, setView] = useState<View>('money');
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Segmented
        label="League section"
        value={view}
        onChange={setView}
        options={[
          { value: 'money', label: 'Money' },
          { value: 'season', label: 'Season' },
          { value: 'trades', label: 'Trades' },
          { value: 'rules', label: 'Rules' },
        ]}
      />
      {view === 'money' && <Money sim={sim} clinch={clinch} teams={teams} myTeamId={myTeamId} />}
      {view === 'season' && <Season data={data} teams={teams} myTeamId={myTeamId} />}
      {view === 'trades' && <Trades data={data} teams={teams} />}
      {view === 'rules' && <Rules />}
    </div>
  );
}
