'use client';

import { formatMoney, formatOdds } from '../lib/format';
import { ENTRY_FEE, PAYOUTS, PUNISHMENT, TEAM_COUNT } from '../lib/rules';
import type { ClinchInfo, SimulationResult } from '../lib/simulator';
import { Heading, Section, type TeamLookup } from './ui';

/** What is in the pot, who gets it, and what each team can expect to win. */
export function Money({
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
        <Heading title="Money outlook" hint={`Average winnings across every possible finish. Green beats the $${ENTRY_FEE} entry, red doesn’t.`} />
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
