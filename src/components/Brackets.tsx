'use client';

import { Fragment, useMemo } from 'react';
import type { BracketGame, BracketPicks, BracketResult, Contender } from '../lib/bracket';
import { SLOT_WEEK, SLOTS, type BracketId, type Slot, type SlotId } from '../lib/bracketShape';
import { formatOdds, formatPoints } from '../lib/format';
import { teamForms } from '../lib/scouting';
import type { Game, TeamInfo } from '../lib/types';
import { currentBracketWeek, type BracketWeek } from '../lib/viewState';
import { PAYOUTS, PUNISHMENT } from '../lib/rules';
import { OddsTable, RootingGuide } from './PlayoffTools';
import { Scouting } from './Scouting';
import { Heading, QuietButton, Section, Segmented, type TeamLookup } from './ui';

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

  /** The line between the two sides, so each box reads as one game. */
  const versus = (
    <div className="flex h-5 items-center gap-2 px-3">
      <span className="h-px flex-1 bg-faint/40" />
      <span className="text-xs font-extrabold tracking-wide text-ink">VS</span>
      <span className="h-px flex-1 bg-faint/40" />
    </div>
  );

  return (
    <div data-slot={`${bracket}-${game.slot}`} className="overflow-hidden rounded-xl bg-card ring-1 ring-line">
      {settled.map((team, i) => {
        const side = i as 0 | 1;
        if (!team) {
          return (
            <Fragment key={side}>
              {side === 1 && versus}
              <div className="flex h-[38px] items-center px-3 text-sm text-muted">
                {placeholder(bracket, game.slot, side)}
              </div>
            </Fragment>
          );
        }
        const won = game.winner === team.teamId;
        const lost = game.winner !== undefined && !won;
        const score = game.official?.scores[team.teamId];
        return (
          <Fragment key={side}>
          {side === 1 && versus}
          <button
            type="button"
            disabled={!ready || locked}
            aria-pressed={won}
            onClick={() => onPick(game.slot, won ? undefined : team.teamId)}
            className={`flex h-[38px] w-full items-center gap-2 rounded-lg px-3 text-left text-sm ${
              won ? 'bg-accent-soft ring-2 ring-inset ring-accent' : ready && !locked ? 'hover:bg-raised' : ''
            } ${lost ? 'text-faint' : ''}`}
          >
            <span className={`w-4 shrink-0 text-right text-xs tabular-nums ${won ? 'text-accent' : 'text-muted'}`}>
              {team.seed}
            </span>
            <span className={`line-clamp-2 min-w-0 flex-1 text-[13px] leading-tight ${won || team.teamId === myTeamId ? 'font-bold' : 'font-medium'}`}>
              {teams[team.teamId].name}
            </span>
            <span className={`shrink-0 text-xs tabular-nums ${won ? 'font-bold text-accent' : 'text-muted'}`}>
              {score !== undefined && (locked || score > 0)
                ? formatPoints(score)
                : won
                  ? '✓'
                  : ready && !game.winner
                    ? formatOdds(team.winIfThere)
                    : ''}
            </span>
          </button>
          </Fragment>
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
/** Elbow lines. A game is 96px tall: middle at 48, its sides centred at 19 and 77. */
const CONNECTORS = [
  [0, 84, 1, 113],
  [0, 224, 1, 253],
  [1, 84, 2, 125],
  [1, 224, 2, 183],
] as const;

export function Brackets({
  bracket,
  week,
  onBracket,
  onWeek,
  results,
  teams,
  myTeamId,
  seedNote,
  picks,
  onPick,
  onReset,
  run,
  onPlayOut,
  section,
  games,
  teamList,
}: {
  /** Which part of the Playoffs tab to show. */
  section: 'bracket' | 'odds';
  games: readonly Game[];
  teamList: readonly TeamInfo[];
  bracket: BracketId;
  week: BracketWeek;
  onBracket: (next: BracketId) => void;
  onWeek: (next: BracketWeek) => void;
  results: Record<BracketId, BracketResult>;
  teams: TeamLookup;
  myTeamId: string | null;
  seedNote: string;
  picks: BracketPicks;
  onPick: (id: SlotId, teamId: string | undefined) => void;
  onReset: (bracket: BracketId) => void;
  /** Runs this bracket with a different set of picks, without changing what is on screen. */
  run: (bracket: BracketId, picks: BracketPicks) => BracketResult;
  /** Fills every game still open: with the favorites, or by rolling the odds. */
  onPlayOut: (bracket: BracketId, mode: 'favorites' | 'roll') => void;
}) {
  const result = results[bracket];
  const copy = BRACKET_COPY[bracket];
  // Rounds already played drop off: the bracket only looks forward. Results stay under League.
  const firstWeek = Number(currentBracketWeek(games));
  const firstColumn = firstWeek - 15;
  const shift = COLUMN_X[firstColumn];
  const shownWeek = Number(week) < firstWeek ? String(firstWeek) : week;
  const visible = (slot: Slot) => SLOT_WEEK[slot] >= firstWeek;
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

  const forms = useMemo(() => teamForms(teamList, games), [teamList, games]);
  // Only games still to play: a finished game has nothing left to scout.
  const played = new Set(games.filter((g) => g.slot && g.status === 'final').map((g) => g.slot));
  const scouted = SLOTS.flatMap((slot) => {
    const sides = result.games[slot].sides;
    return sides[0].length === 1 && sides[1].length === 1 && !played.has(`${bracket}-${slot}`)
      ? [{ slot, a: sides[0][0], b: sides[1][0] }]
      : [];
  });

  const toggle = (withSim: boolean) => (
    <div className="flex flex-wrap items-center gap-2">
      <div className="w-full sm:w-72">
        <Segmented
          label="Bracket"
          value={bracket}
          onChange={onBracket}
          options={[
            { value: 'playoff', label: 'Playoffs' },
            { value: 'consolation', label: 'Consolation' },
          ]}
        />
      </div>
      {withSim && (
        <>
          <QuietButton onClick={() => onPlayOut(bracket, 'favorites')}>Favorites</QuietButton>
          <QuietButton onClick={() => onPlayOut(bracket, 'roll')}>Sim it</QuietButton>
          <QuietButton onClick={() => onReset(bracket)} disabled={!hasPicks}>
            Reset
          </QuietButton>
        </>
      )}
    </div>
  );

  if (section === 'odds') {
    return (
      <div className="space-y-8">
        {toggle(false)}
        <OddsTable bracket={bracket} result={result} teams={teams} myTeamId={myTeamId} />
        <RootingGuide
          bracket={bracket}
          result={result}
          run={(next) => run(bracket, next)}
          picks={Object.fromEntries(Object.entries(picks).filter(([id]) => id.startsWith(`${bracket}-`)))}
          teams={teams}
          myTeamId={myTeamId}
        />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <Section>
        <Heading
          title="Live bracket"
          hint={`${seedNote} Tap a team to pick a winner and see the odds change.`.trim()}
        />
        {toggle(true)}

        {/* Wide screens: the rounds still to play. */}
        <div className="mt-4 hidden overflow-x-auto p-px min-[900px]:block">
          <div className="relative mx-auto h-[276px]" style={{ width: 820 - shift }}>
            {(['Week 15', 'Week 16 · Semifinals', 'Week 17 · Final'] as const).map((label, i) =>
              i < firstColumn ? null : (
                <p
                  key={label}
                  className="absolute top-0 text-sm font-semibold text-muted"
                  style={{ left: COLUMN_X[i] - shift, width: CARD_WIDTH }}
                >
                  {label}
                </p>
              ),
            )}
            <svg className="absolute inset-0" width={820 - shift} height="276" aria-hidden="true">
              {CONNECTORS.filter(([from]) => from >= firstColumn).map(([from, y1, to, y2]) => {
                const x1 = COLUMN_X[from] - shift + CARD_WIDTH;
                const x2 = COLUMN_X[to] - shift;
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
            {(Object.keys(TREE) as Slot[]).filter(visible).map((slot) => (
              <div
                key={slot}
                className="absolute"
                style={{ left: COLUMN_X[TREE[slot]!.column] - shift, top: TREE[slot]!.top, width: CARD_WIDTH }}
              >
                {matchup(slot)}
              </div>
            ))}
            <div className="absolute" style={{ left: COLUMN_X[2] - shift, top: 214, width: CARD_WIDTH }}>
              {announcement}
            </div>
          </div>
          <div
            className="mx-auto mt-4 grid gap-x-[50px] border-t border-line pt-3"
            style={{ width: 820 - shift, gridTemplateColumns: `repeat(${3 - firstColumn}, ${CARD_WIDTH}px)` }}
          >
            {(['fifth', 'third'] as const).filter(visible).map((slot) => (
              <div key={slot} style={{ gridColumn: (slot === 'fifth' ? 1 : 2) - firstColumn + 1 }}>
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
            value={shownWeek as BracketWeek}
            onChange={onWeek}
            options={[
              { value: '15' as const, label: 'Week 15' },
              { value: '16' as const, label: 'Week 16' },
              { value: '17' as const, label: 'Week 17' },
            ].filter((o) => Number(o.value) >= firstWeek)}
          />
          {(Object.keys(SLOT_WEEK) as Slot[])
            .filter((slot) => String(SLOT_WEEK[slot]) === shownWeek)
            .sort((x, y) => Number(x === 'third' || x === 'fifth') - Number(y === 'third' || y === 'fifth'))
            .map((slot) => (
              <div key={slot}>
                <p className="mb-1 text-xs font-semibold text-muted">{copy.titles[slot]}</p>
                {matchup(slot)}
              </div>
            ))}
          {shownWeek === '15' && (
            <p className="text-sm text-muted">
              Seeds {bracket === 'playoff' ? '1 and 2' : '7 and 8'} have a bye this week.
            </p>
          )}
          {shownWeek === '17' && announcement}
        </div>
        {mileLoser && (
          <p className="mt-4 rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">
            <b>{teams[mileLoser].name}</b> does the {PUNISHMENT.toLowerCase()}.
          </p>
        )}
      </Section>

      {scouted.length > 0 && (
        <Section>
          <Heading title="Matchup scouting" hint="Season stats for each game still to play. Tap one to open it." />
          <div className="space-y-2">
            {scouted.map(({ slot, a, b }) => (
              <Scouting
                key={slot}
                title={`${copy.titles[slot].split(' · ')[0]} · Week ${SLOT_WEEK[slot]}`}
                a={{ teamId: a.teamId, seed: a.seed }}
                b={{ teamId: b.teamId, seed: b.seed }}
                forms={forms}
                games={games}
                teams={teams}
              />
            ))}
          </div>
        </Section>
      )}
    </div>
  );
}
