'use client';

import { useState } from 'react';
import type { BracketGame, BracketPicks, BracketResult, Contender } from '../lib/bracket';
import { SLOT_WEEK, type BracketId, type Slot, type SlotId } from '../lib/bracketShape';
import { formatOdds, formatPoints } from '../lib/format';
import { PAYOUTS, PUNISHMENT } from '../lib/rules';
import { Card, Heading, QuietButton, Segmented, type TeamLookup } from './ui';

const BRACKET_COPY: Record<BracketId, { titles: Record<Slot, string>; winner: string }> = {
  playoff: {
    winner: `Champion · $${PAYOUTS[1]}`,
    titles: {
      q1: 'Quarterfinal',
      q2: 'Quarterfinal',
      s1: 'Semifinal',
      s2: 'Semifinal',
      fifth: '5th place game',
      final: `Championship · winner $${PAYOUTS[1]}, runner-up $${PAYOUTS[2]}`,
      third: `3rd place game · winner $${PAYOUTS[3]}`,
    },
  },
  consolation: {
    winner: `Consolation winner · $${PAYOUTS[7]}`,
    titles: {
      q1: 'Round 1',
      q2: 'Round 1',
      s1: 'Semifinal',
      s2: 'Semifinal',
      fifth: `11th place game · loser does the ${PUNISHMENT.toLowerCase()}`,
      final: `Consolation final · winner $${PAYOUTS[7]}`,
      third: '9th place game',
    },
  },
};

/** What to call a side before anyone has reached it. */
function placeholder(bracket: BracketId, slot: Slot, side: 0 | 1): string {
  const o = bracket === 'playoff' ? 0 : 6;
  const first = `${4 + o}/${5 + o}`;
  const second = `${3 + o}/${6 + o}`;
  if (slot === 's1') return `Winner of ${first}`;
  if (slot === 's2') return `Winner of ${second}`;
  if (slot === 'fifth') return `Loser of ${side === 0 ? first : second}`;
  if (slot === 'final') return `Winner of semifinal ${side + 1}`;
  if (slot === 'third') return `Loser of semifinal ${side + 1}`;
  return 'To be decided';
}

function Matchup({
  bracket,
  game,
  teams,
  myTeamId,
  onPick,
}: {
  bracket: BracketId;
  game: BracketGame;
  teams: TeamLookup;
  myTeamId: string | null;
  onPick: (slot: Slot, teamId: string | undefined) => void;
}) {
  const settled: Array<Contender | null> = game.sides.map((s) => (s.length === 1 ? s[0] : null));
  const ready = settled[0] !== null && settled[1] !== null;
  const locked = game.official?.isFinal ?? false;

  return (
    <div data-slot={`${bracket}-${game.slot}`} className="overflow-hidden rounded-xl border border-line bg-card">
      {settled.map((team, i) => {
        const side = i as 0 | 1;
        if (!team) {
          return (
            <div key={side} className={`flex h-[38px] items-center px-3 text-sm italic text-muted ${side ? 'border-t border-line' : ''}`}>
              {placeholder(bracket, game.slot, side)}
            </div>
          );
        }
        const won = game.winner === team.teamId;
        const lost = game.winner !== undefined && !won;
        const score = game.official?.scores[team.teamId];
        return (
          <button
            key={side}
            type="button"
            disabled={!ready || locked}
            aria-pressed={won}
            onClick={() => onPick(game.slot, won ? undefined : team.teamId)}
            className={`flex h-[38px] w-full items-center gap-2 px-3 text-left text-sm ${side ? 'border-t border-line' : ''} ${
              won ? 'bg-accent text-white' : ready && !locked ? 'hover:bg-accent-soft' : ''
            } ${lost ? 'text-faint' : ''}`}
          >
            <span className={`w-4 shrink-0 text-right text-xs tabular-nums ${won ? 'text-white/80' : 'text-muted'}`}>
              {team.seed}
            </span>
            <span className={`line-clamp-2 min-w-0 flex-1 text-[13px] leading-tight ${won || team.teamId === myTeamId ? 'font-bold' : 'font-medium'}`}>
              {teams[team.teamId].name}
            </span>
            <span className={`shrink-0 text-xs tabular-nums ${won ? 'text-white' : 'text-muted'}`}>
              {score !== undefined && (locked || score > 0)
                ? formatPoints(score)
                : won
                  ? '✓'
                  : ready && !game.winner
                    ? formatOdds(team.winIfThere)
                    : ''}
            </span>
          </button>
        );
      })}
    </div>
  );
}

const CARD_WIDTH = 240;
const COLUMN_X = [0, 290, 580] as const;
/** Top edge of each game in the wide layout. */
const TREE: Partial<Record<Slot, { column: 0 | 1 | 2; top: number }>> = {
  q1: { column: 0, top: 36 },
  q2: { column: 0, top: 176 },
  s1: { column: 1, top: 36 },
  s2: { column: 1, top: 176 },
  final: { column: 2, top: 106 },
};
/** Elbow lines. A card is 78px tall, its rows centred at 20 and 58. */
const CONNECTORS = [
  [0, 75, 1, 94],
  [0, 215, 1, 234],
  [1, 75, 2, 126],
  [1, 215, 2, 164],
] as const;

export function Brackets({
  results,
  teams,
  myTeamId,
  seedNote,
  picks,
  onPick,
  onReset,
}: {
  results: Record<BracketId, BracketResult>;
  teams: TeamLookup;
  myTeamId: string | null;
  seedNote: string;
  picks: BracketPicks;
  onPick: (id: SlotId, teamId: string | undefined) => void;
  onReset: (bracket: BracketId) => void;
}) {
  const [bracket, setBracket] = useState<BracketId>('playoff');
  const [week, setWeek] = useState<'15' | '16' | '17'>('15');
  const result = results[bracket];
  const copy = BRACKET_COPY[bracket];
  const champion = result.games.final.winner;
  const mileLoser =
    bracket === 'consolation' && result.games.fifth.winner
      ? result.games.fifth.sides.map((s) => s[0].teamId).find((id) => id !== result.games.fifth.winner)
      : undefined;
  const hasPicks = Object.keys(picks).some((id) => id.startsWith(bracket));

  const matchup = (slot: Slot) => (
    <Matchup
      bracket={bracket}
      game={result.games[slot]}
      teams={teams}
      myTeamId={myTeamId}
      onPick={(s, teamId) => onPick(`${bracket}-${s}`, teamId)}
    />
  );

  const announcement = (
    <>
      {champion && (
        <p className="rounded-xl bg-bye-soft px-3 py-2 text-center text-sm text-bye">
          <b className="block">{teams[champion].name}</b>
          {copy.winner}
        </p>
      )}
    </>
  );

  return (
    <div className="space-y-4">
      <Card>
        <Heading title="Bracket" hint={`${seedNote} Tap a team to move them on.`} />
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-full sm:w-72">
            <Segmented
              label="Bracket"
              value={bracket}
              onChange={setBracket}
              options={[
                { value: 'playoff', label: 'Playoffs' },
                { value: 'consolation', label: 'Consolation' },
              ]}
            />
          </div>
          <QuietButton onClick={() => onReset(bracket)} disabled={!hasPicks}>
            Reset bracket
          </QuietButton>
        </div>

        {/* Wide screens: the whole tree. */}
        <div className="mt-4 hidden overflow-x-auto min-[900px]:block">
          <div className="relative mx-auto h-[262px] w-[820px]">
            {(['Week 15', 'Week 16 · Semifinals', 'Week 17 · Final'] as const).map((label, i) => (
              <p
                key={label}
                className="absolute top-0 text-xs font-bold uppercase tracking-wide text-muted"
                style={{ left: COLUMN_X[i], width: CARD_WIDTH }}
              >
                {label}
              </p>
            ))}
            <svg className="absolute inset-0" width="820" height="262" aria-hidden="true">
              {CONNECTORS.map(([from, y1, to, y2]) => {
                const x1 = COLUMN_X[from] + CARD_WIDTH;
                const x2 = COLUMN_X[to];
                return (
                  <path
                    key={`${from}-${y1}`}
                    d={`M${x1} ${y1}H${(x1 + x2) / 2}V${y2}H${x2}`}
                    fill="none"
                    stroke="var(--color-faint)"
                    strokeWidth="1.5"
                  />
                );
              })}
            </svg>
            {(Object.keys(TREE) as Slot[]).map((slot) => (
              <div
                key={slot}
                className="absolute"
                style={{ left: COLUMN_X[TREE[slot]!.column], top: TREE[slot]!.top, width: CARD_WIDTH }}
              >
                {matchup(slot)}
              </div>
            ))}
            <div className="absolute" style={{ left: COLUMN_X[2], top: 194, width: CARD_WIDTH }}>
              {announcement}
            </div>
          </div>
          <div className="mx-auto mt-4 grid w-[820px] grid-cols-[240px_240px_240px] gap-x-[50px] border-t border-line pt-3">
            <span />
            {(['fifth', 'third'] as const).map((slot) => (
              <div key={slot}>
                <p className="mb-1 text-xs font-semibold text-muted">{copy.titles[slot]}</p>
                {matchup(slot)}
              </div>
            ))}
          </div>
        </div>

        {/* Phones: one week at a time. */}
        <div className="mt-4 space-y-3 min-[900px]:hidden">
          <Segmented
            label="Week"
            value={week}
            onChange={setWeek}
            options={[
              { value: '15', label: 'Week 15' },
              { value: '16', label: 'Week 16' },
              { value: '17', label: 'Week 17' },
            ]}
          />
          {(Object.keys(SLOT_WEEK) as Slot[])
            .filter((slot) => String(SLOT_WEEK[slot]) === week)
            .sort((x, y) => Number(x === 'third' || x === 'fifth') - Number(y === 'third' || y === 'fifth'))
            .map((slot) => (
              <div key={slot}>
                <p className="mb-1 text-xs font-semibold text-muted">{copy.titles[slot]}</p>
                {matchup(slot)}
              </div>
            ))}
          {week === '15' && (
            <p className="text-sm text-muted">
              Seeds {bracket === 'playoff' ? '1 and 2' : '7 and 8'} have a bye this week.
            </p>
          )}
          {week === '17' && announcement}
        </div>
        {mileLoser && (
          <p className="mt-3 rounded-xl bg-out-soft px-3 py-2 text-sm">
            <b>{teams[mileLoser].name}</b> does the {PUNISHMENT.toLowerCase()}.
          </p>
        )}
      </Card>

      <Card className="mx-auto max-w-2xl">
        <Heading
          title={bracket === 'playoff' ? 'Title odds for this bracket' : 'Consolation odds for this bracket'}
          hint="Includes the winners you’ve tapped."
        />
        <table className="w-full table-fixed text-sm">
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-wide text-muted">
              <th className="pb-1 font-semibold">Team</th>
              <th className="w-20 pb-1 text-right font-semibold">{bracket === 'playoff' ? 'Wins it' : `Wins $${PAYOUTS[7]}`}</th>
              <th className="w-20 pb-1 text-right font-semibold">{bracket === 'playoff' ? 'Top 3' : 'The mile'}</th>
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
                  <td className="py-2 text-right font-bold tabular-nums">{chance(t.finish[0])}</td>
                  <td className="py-2 text-right tabular-nums text-muted">
                    {chance(bracket === 'playoff' ? t.finish[0] + t.finish[1] + t.finish[2] : t.finish[5])}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

/** Exact bracket math, so only a true 0 or 1 prints as certain. */
function chance(p: number): string {
  return formatOdds(p, p > 1 - 1e-9, p < 1e-9);
}
