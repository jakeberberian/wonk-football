'use client';

import { useMemo, useState } from 'react';
import type { BracketPicks, BracketResult } from '../lib/bracket';
import { SLOTS, type BracketId, type Slot, type SlotId } from '../lib/bracketShape';
import { formatMoney, formatOdds } from '../lib/format';
import { PAYOUTS, PUNISHMENT } from '../lib/rules';
import { Heading, Section, TeamSelect, type TeamLookup } from './ui';

/** Exact bracket math, so only a true 0 or 1 prints as certain. */
export function chance(p: number): string {
  return formatOdds(p, p > 1 - 1e-9, p < 1e-9);
}

/** What a team's finishes are worth: the title game pays 1st and 2nd, the 3rd place game pays 3rd. */
function averagePrize(bracket: BracketId, finish: readonly number[]): number {
  return bracket === 'playoff'
    ? finish[0] * PAYOUTS[1] + finish[1] * PAYOUTS[2] + finish[2] * PAYOUTS[3]
    : finish[0] * PAYOUTS[7];
}

const SLOT_NAME: Record<BracketId, Record<Slot, string>> = {
  playoff: {
    q1: 'Quarterfinal',
    q2: 'Quarterfinal',
    s1: 'Semifinal',
    s2: 'Semifinal',
    fifth: '5th place game',
    final: 'Championship',
    third: '3rd place game',
  },
  consolation: {
    q1: 'Round 1',
    q2: 'Round 1',
    s1: 'Semifinal',
    s2: 'Semifinal',
    fifth: '11th place game',
    final: 'Consolation final',
    third: '9th place game',
  },
};

/** Every team's chances in one bracket, with what each is worth in prize money. */
export function OddsTable({
  bracket,
  result,
  teams,
  myTeamId,
}: {
  bracket: BracketId;
  result: BracketResult;
  teams: TeamLookup;
  myTeamId: string | null;
}) {
  const playoff = bracket === 'playoff';
  return (
    <Section className="mx-auto max-w-2xl border-t border-line pt-6">
      <Heading
        title={playoff ? 'Title odds' : 'Consolation odds'}
        hint="Exact odds from every way the bracket can play out. Includes the winners you’ve tapped."
      />
      <table className="w-full table-fixed text-sm [&_tr>*:first-child]:pl-2 [&_tr>*:last-child]:pr-2">
        <thead>
          <tr className="border-b border-line text-left text-xs text-muted">
            <th className="pb-1.5 font-medium">Team</th>
            <th className="w-[4.25rem] pb-1.5 text-right font-medium">Final</th>
            <th className="w-[4.25rem] pb-1.5 text-right font-medium">{playoff ? 'Wins it' : `Wins $${PAYOUTS[7]}`}</th>
            <th className="w-[4.25rem] pb-1.5 text-right font-medium">{playoff ? 'Avg. prize' : 'The mile'}</th>
          </tr>
        </thead>
        <tbody>
          {[...result.teams]
            .sort((x, y) => y.finish[0] - x.finish[0] || x.seed - y.seed)
            .map((t) => (
              <tr key={t.teamId} className={`border-t border-line ${t.teamId === myTeamId ? 'bg-accent-soft' : ''}`}>
                <td className="py-2 pr-2">
                  <span className="mr-2 text-xs text-muted">{t.seed}</span>
                  <span className="font-semibold">{teams[t.teamId].name}</span>
                </td>
                <td className="py-2 text-right tabular-nums text-muted">{chance(t.finish[0] + t.finish[1])}</td>
                <td className="py-2 text-right font-bold tabular-nums">{chance(t.finish[0])}</td>
                <td className="py-2 text-right tabular-nums text-muted">
                  {playoff ? formatMoney(averagePrize(bracket, t.finish)) : chance(t.finish[5])}
                </td>
              </tr>
            ))}
        </tbody>
      </table>
      {!playoff && (
        <p className="mt-2 px-2 text-xs text-muted">
          The mile is the {PUNISHMENT.toLowerCase()}: the loser of the 11th place game does it.
        </p>
      )}
    </Section>
  );
}

/**
 * For one team: how its chances change with each game still to play. Every game
 * with both sides settled is run both ways through the exact bracket math.
 */
export function RootingGuide({
  bracket,
  result,
  run,
  picks,
  teams,
  myTeamId,
}: {
  bracket: BracketId;
  result: BracketResult;
  run: (picks: BracketPicks) => BracketResult;
  /** The picks in force for this bracket. */
  picks: BracketPicks;
  teams: TeamLookup;
  myTeamId: string | null;
}) {
  const inBracket = result.teams.map((t) => t.teamId);
  const [chosen, setChosen] = useState<string | null>(null);
  const teamId =
    chosen && inBracket.includes(chosen) ? chosen : myTeamId && inBracket.includes(myTeamId) ? myTeamId : inBracket[0];
  const playoff = bracket === 'playoff';

  const rows = useMemo(() => {
    const out: Array<{
      slot: Slot;
      sides: Array<{ id: string; title: number; mile: number }>;
    }> = [];
    for (const slot of SLOTS) {
      const game = result.games[slot];
      if (game.winner || game.official?.isFinal) continue;
      if (game.sides[0].length !== 1 || game.sides[1].length !== 1) continue;
      const sides = game.sides.map((s) => {
        const winner = s[0].teamId;
        const next = run({ ...picks, [`${bracket}-${slot}` as SlotId]: winner });
        const me = next.teams.find((t) => t.teamId === teamId);
        return { id: winner, title: me?.finish[0] ?? 0, mile: me?.finish[5] ?? 0 };
      });
      out.push({ slot, sides });
    }
    return out;
  }, [bracket, result, run, picks, teamId]);

  if (!teamId) return null;
  const teamList = inBracket.map((id) => teams[id]);
  const mine = result.teams.find((t) => t.teamId === teamId);

  return (
    <Section className="mx-auto max-w-2xl border-t border-line pt-6">
      <Heading
        title="Who to root for"
        hint={
          playoff
            ? 'Your title chances if each game goes either way.'
            : 'Your chances of winning it, and of doing the mile, if each game goes either way.'
        }
      />
      <div className="mb-3 max-w-xs">
        <TeamSelect teams={teamList} value={teamId} onChange={setChosen} />
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted">Every game in this bracket is settled.</p>
      ) : (
        <ul className="divide-y divide-line">
          {rows.map(({ slot, sides }) => {
            const [a, b] = sides;
            const gap = playoff ? a.title - b.title : a.title - b.title - (a.mile - b.mile) * 0.5;
            const rootFor = Math.abs(gap) < 0.005 ? null : gap > 0 ? a.id : b.id;
            const involved = a.id === teamId || b.id === teamId;
            return (
              <li key={slot} className="py-3">
                <p className="text-xs font-semibold text-muted">{SLOT_NAME[bracket][slot]}</p>
                <div className="mt-1 grid grid-cols-2 gap-2">
                  {sides.map((side) => {
                    const best = rootFor === side.id;
                    return (
                      <div
                        key={side.id}
                        className={`rounded-lg px-3 py-2 ring-1 ${best ? 'bg-accent-soft ring-accent' : 'ring-line'}`}
                      >
                        <p className="text-xs text-muted">If {teams[side.id].name} wins</p>
                        <p className="text-base font-bold tabular-nums">{chance(side.title)}</p>
                        {!playoff && <p className="text-xs tabular-nums text-muted">mile {chance(side.mile)}</p>}
                      </div>
                    );
                  })}
                </div>
                <p className="mt-1 text-xs text-muted">
                  {rootFor === null
                    ? 'This game does not move your chances.'
                    : involved
                      ? rootFor === teamId
                        ? 'Win this one.'
                        : 'Bad news if you lose, but it is out of your hands.'
                      : `Root for ${teams[rootFor].name}.`}
                </p>
              </li>
            );
          })}
        </ul>
      )}
      {mine && (
        <p className="mt-3 text-xs text-muted">
          Right now: {chance(mine.finish[0])} to win {playoff ? 'the title' : `$${PAYOUTS[7]}`}
          {playoff ? '' : `, ${chance(mine.finish[5])} to do the mile`}.
        </p>
      )}
    </Section>
  );
}
