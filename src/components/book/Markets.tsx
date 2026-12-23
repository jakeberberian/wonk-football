'use client';

import { Fragment, useState } from 'react';
import {
  freeParlayOffer,
  usedBoost,
  type Bet,
  type BookSettings,
  FUTURE_MARKETS,
  GAME_EXTRA_MARKETS,
  MARGIN_BANDS,
  MARGIN_WORDS,
  MARKET_TITLES,
  ordinal,
  SEASON_MARKETS,
  SPECIAL_MARKETS,
  type BoardLine,
  type Market,
  WEEK_LADDERS,
} from '../../lib/book';
import { formatRecord } from '../../lib/format';
import { formatLine } from '../../lib/odds';
import type { TeamRecord } from '../../lib/simulator';
import type { Game } from '../../lib/types';
import { Heading, Section, Versus, type TeamLookup } from '../ui';
import { PriceButton, type Counter } from './parts';

const find = (lines: readonly BoardLine[], market: Market, pick: string, gameId: string | null = null) =>
  lines.find((l) => l.market === market && l.pick === pick && l.gameId === gameId);

/** A reminder that the week's boost token is there to use. */
export function BoostBanner({
  week,
  settings,
  bets,
}: {
  week: number;
  settings: BookSettings;
  bets: readonly Bet[] | undefined;
}) {
  const boost = settings.boost;
  if (!boost?.enabled) return null;
  const used = bets ? usedBoost(bets, week) : false;
  return (
    <p data-boost-banner className="rounded-xl border border-accent/60 bg-card px-3 py-2 text-sm">
      <strong className="text-accent">Boost: +{boost.pct ?? 25}% on one bet a week.</strong>{' '}
      <span className="text-muted">
        {used ? 'You’ve used this week’s.' : `Turn it on in the bet slip for any bet of $${boost.maxStake ?? 25} or less.`}
      </span>
    </p>
  );
}

/** The week's free parlay, while there is one to use. */
export function FreeParlayBanner({
  week,
  settings,
  bets,
}: {
  week: number;
  settings: BookSettings;
  bets: readonly Bet[] | undefined;
}) {
  if (!settings.freeParlay?.enabled) return null;
  const offer = freeParlayOffer(settings, bets, week);
  return (
    <p data-free-banner className="rounded-xl border border-in/60 bg-card px-3 py-2 text-sm">
      <strong className="text-in">Free ${settings.freeParlay.stake} parlay this week.</strong>{' '}
      <span className="text-muted">
        {offer
          ? `Pick ${offer.minLegs} or more game lines and turn it on in the slip. A win pays the profit. A loss costs nothing.`
          : 'You’ve used this week’s.'}
      </span>
    </p>
  );
}

export function GameLinesBoard({
  lines,
  games,
  teams,
  records,
  myTeamId,
  counter,
  showExtras = true,
}: {
  lines: readonly BoardLine[];
  games: readonly Game[];
  teams: TeamLookup;
  records: Record<string, TeamRecord>;
  myTeamId: string | null;
  counter: Counter;
  /** Off while a parlay is being built: extra bets can't be parlayed. */
  showExtras?: boolean;
}) {
  const offered = games
    .filter((g) => lines.some((l) => l.gameId === g.id))
    .sort((x, y) => Number(has(y, myTeamId)) - Number(has(x, myTeamId)));
  if (!offered.length) return <p className="text-sm text-muted">No game lines this week.</p>;
  const columns = 'grid grid-cols-[minmax(0,1fr)_4.25rem_4.25rem_4.25rem] items-center gap-1.5';
  return (
    <div className="space-y-3">
      <div className={`${columns} px-3 pt-1 text-center text-xs text-muted`}>
        <span />
        <span>Spread</span>
        <span>Total</span>
        <span>Money</span>
      </div>
      {offered.map((game) => (
        <div key={game.id} className="rounded-xl bg-card p-3" data-matchup={game.id}>
          {[game.teamAId, game.teamBId].map((id, i) => {
            const name = teams[id].name;
            const record = records[id];
            return (
              <Fragment key={id}>
                {i === 1 && (
                  <div className="my-1.5 flex items-center gap-2">
                    <Versus />
                    <span className="h-px flex-1 bg-faint/40" />
                  </div>
                )}
                <div className={columns} data-line={id}>
                  <span className="min-w-0">
                    <span className="line-clamp-2 text-sm font-bold leading-tight">{name}</span>
                    {record && (
                      <span className="text-xs text-muted">{formatRecord(record.wins, record.losses, record.ties)}</span>
                    )}
                  </span>
                  <PriceButton line={find(lines, 'spread', id, game.id)} counter={counter} describe={`${name} spread`} />
                  <PriceButton
                    line={find(lines, 'total', i === 0 ? 'over' : 'under', game.id)}
                    counter={counter}
                    describe={`${name} game total`}
                  />
                  <PriceButton line={find(lines, 'moneyline', id, game.id)} counter={counter} describe={`${name} to win`} />
                </div>
              </Fragment>
            );
          })}
          {showExtras && <MoreBets game={game} lines={lines} teams={teams} counter={counter} />}
        </div>
      ))}
    </div>
  );
}

/** Team totals, alternate lines and winning margins for one game, tucked away until asked for. */
function MoreBets({
  game,
  lines,
  teams,
  counter,
}: {
  game: Game;
  lines: readonly BoardLine[];
  teams: TeamLookup;
  counter: Counter;
}) {
  const [open, setOpen] = useState(false);
  const mine = lines.filter((l) => l.gameId === game.id && (GAME_EXTRA_MARKETS as readonly string[]).includes(l.market));
  if (!mine.length) return null;
  const at = (market: Market, pick: string) => mine.find((l) => l.market === market && l.pick === pick);
  const [a, b] = [game.teamAId, game.teamBId];
  const nameA = teams[a].name;
  const nameB = teams[b].name;
  const heading = 'mb-1 border-b border-line pb-1 text-sm font-bold';
  const head = 'grid items-end gap-1.5 pb-1 text-center text-xs text-muted';

  // Alternate spreads are listed by team A's number, with B's side of the same bet beside it.
  const spreadRows = mine
    .filter((l) => l.market === 'alt_spread' && l.pick.startsWith(`${a}|`))
    .map((l) => l.line ?? 0);
  const spreads = [...new Set([...spreadRows, ...mine.filter((l) => l.market === 'alt_spread').map((l) => (l.pick.startsWith(`${b}|`) ? -(l.line ?? 0) : 0))])]
    .filter((n) => n !== 0)
    .sort((x, y) => x - y);
  const totals = [...new Set(mine.filter((l) => l.market === 'alt_total').map((l) => l.line ?? 0))].sort((x, y) => x - y);
  const cols2 = 'grid-cols-2';

  return (
    <div className="mt-2 border-t border-line pt-1" data-more={game.id}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex min-h-10 w-full items-center justify-between text-sm font-semibold text-accent"
      >
        <span>More bets</span>
        <span aria-hidden className="text-lg leading-none">{open ? '−' : '+'}</span>
      </button>
      {open && (
        <div className="space-y-3 pb-1 pt-1">
          <section data-more-totals>
            <h3 className={heading}>Team totals</h3>
            {[a, b].map((id) => {
              // The main number has a plain pick; every other number carries its own after the way.
              const numbers = [
                ...new Set(mine.filter((l) => l.market === 'team_total' && l.pick.startsWith(`${id}|`)).map((l) => l.line ?? 0)),
              ].sort((x, y) => x - y);
              const mainNumber = mine.find((l) => l.market === 'team_total' && l.pick.startsWith(`${id}|`) && l.pick.split('|').length === 2)?.line;
              return (
                <div key={id} className="py-0.5" data-team-total={id}>
                  <div className="line-clamp-2 pb-0.5 pt-1 text-xs font-semibold leading-tight text-muted">{teams[id].name}</div>
                  {numbers.map((n) => (
                    <div key={n} className="grid grid-cols-2 gap-1.5 py-px">
                      {(['over', 'under'] as const).map((way) => {
                        const line = at('team_total', n === mainNumber ? `${id}|${way}` : `${id}|${way}|${n}`);
                        return (
                          <PriceButton
                            compact
                            key={way}
                            line={line}
                            counter={counter}
                            label={`${way === 'over' ? 'O' : 'U'} ${n}`}
                            describe={`${teams[id].name} ${way} ${n} points`}
                          />
                        );
                      })}
                    </div>
                  ))}
                </div>
              );
            })}
          </section>

          {spreads.length > 0 && (
            <section data-more-spreads>
              <h3 className={heading}>Alternate spread</h3>
              <div className={`${head} ${cols2}`}>
                <span className="truncate">{nameA}</span>
                <span className="truncate">{nameB}</span>
              </div>
              {spreads.map((n) => (
                <div key={n} className={`grid ${cols2} gap-1.5 py-px`}>
                  {[
                    { id: a, number: n },
                    { id: b, number: -n },
                  ].map(({ id, number }) => {
                    const line = at('alt_spread', `${id}|${number}`);
                    return (
                      <PriceButton
                        compact
                        key={id}
                        line={line}
                        counter={counter}
                        label={formatLine(number)}
                        describe={`${teams[id].name} ${formatLine(number)} alternate spread`}
                      />
                    );
                  })}
                </div>
              ))}
            </section>
          )}

          {totals.length > 0 && (
            <section data-more-totals-alt>
              <h3 className={heading}>Alternate total</h3>
              <div className={`${head} ${cols2}`}>
                <span>Over</span>
                <span>Under</span>
              </div>
              {totals.map((n) => (
                <div key={n} className={`grid ${cols2} gap-1.5 py-px`}>
                  {(['over', 'under'] as const).map((way) => (
                    <PriceButton
                      compact
                      key={way}
                      line={at('alt_total', `${way}|${n}`)}
                      counter={counter}
                      label={`${way === 'over' ? 'O' : 'U'} ${n}`}
                      describe={`${way} ${n} alternate total`}
                    />
                  ))}
                </div>
              ))}
            </section>
          )}

          <section data-more-margin>
            <h3 className={heading}>Winning margin</h3>
            <div className="grid grid-cols-[minmax(0,1fr)_4.25rem_4.25rem_4.25rem] items-end gap-1.5 pb-1 text-center text-xs text-muted">
              <span className="text-left">Wins by</span>
              {MARGIN_BANDS.map((band) => (
                <span key={band}>{MARGIN_WORDS[band].replace(' or more', '+').replace(' to ', '–')}</span>
              ))}
            </div>
            {[a, b].map((id) => (
              <div key={id} className="grid grid-cols-[minmax(0,1fr)_4.25rem_4.25rem_4.25rem] items-center gap-1.5 py-0.5">
                <span className="line-clamp-2 text-sm leading-tight">{teams[id].name}</span>
                {MARGIN_BANDS.map((band) => (
                  <PriceButton
                    key={band}
                    line={at('margin', `${id}|${band}`)}
                    counter={counter}
                    describe={`${teams[id].name} wins by ${MARGIN_WORDS[band]}`}
                  />
                ))}
              </div>
            ))}
          </section>
        </div>
      )}
    </div>
  );
}

const has = (g: Game, id: string | null) => g.teamAId === id || g.teamBId === id;

const SHORT_LIST = 5;

/** One "pick a team" market, shortest price first. */
function TeamList({
  title,
  hint,
  lines,
  teams,
  counter,
  collapse = false,
}: {
  title: string;
  hint?: string;
  lines: readonly BoardLine[];
  teams: TeamLookup;
  counter: Counter;
  collapse?: boolean;
}) {
  const [all, setAll] = useState(false);
  const implied = (price: number) => (price < 0 ? -price / (100 - price) : 100 / (price + 100));
  // An exact matchup picks two teams at once.
  const name = (pick: string) => pick.split('|').map((id) => teams[id].name).join(' vs ');
  const sorted = [...lines].sort(
    (x, y) => implied(y.price) - implied(x.price) || name(x.pick).localeCompare(name(y.pick)),
  );
  const shown = collapse && !all ? sorted.slice(0, SHORT_LIST) : sorted;
  return (
    <Section>
      <Heading title={title} hint={hint} />
      {!sorted.length && <p className="text-sm text-muted">Nothing on offer. It’s decided, or too lopsided to price.</p>}
      <ul>
        {shown.map((l) => (
          <li
            key={l.key}
            className="grid grid-cols-[minmax(0,1fr)_5.5rem] items-center gap-2 border-t border-line py-1.5"
          >
            <span className="text-sm font-semibold leading-tight">{name(l.pick)}</span>
            <PriceButton line={l} counter={counter} describe={`${title}: ${name(l.pick)}`} />
          </li>
        ))}
      </ul>
      {collapse && sorted.length > SHORT_LIST && (
        <button type="button" onClick={() => setAll(!all)} className="min-h-10 text-sm font-semibold text-accent">
          {all ? 'Show fewer' : `Show all ${sorted.length}`}
        </button>
      )}
    </Section>
  );
}

const ANSWERS: Record<string, string> = { yes: 'Yes', no: 'No', over: 'Over', under: 'Under' };

/** A line on a question that has one: the over/under number. */
const hasNumber = (market: Market) => market === 'best_score' || (WEEK_NUMBERS as readonly string[]).includes(market);
const WEEK_NUMBERS = ['week_points', 'lowest_score', 'closest_game', 'upsets', 'biggest_margin', 'highest_game', 'high_scores', 'low_games', 'blowouts'] as const;
const HINTS: Partial<Record<Market, string>> = {
  week_points: 'All 12 scores added together.',
  lowest_score: 'The lowest single score of the week.',
  closest_game: 'The smallest gap between two teams in any game.',
  upsets: 'An underdog is the team with the plus spread.',
  biggest_margin: 'The widest gap between two teams in any game.',
  highest_game: 'The most points scored by both teams in any one game.',
  high_scores: 'How many of the week’s scores reach 150.',
  low_games: 'The fewest points scored by both teams in any one game.',
  blowouts: 'How many games end with the winner ahead by 30 or more.',
  semis_close: 'Both playoff semifinals end within 10 points.',
};

/** Yes/no or over/under questions. A side that isn't sold is simply left out. */
function Questions({
  lines,
  markets,
  counter,
}: {
  lines: readonly BoardLine[];
  markets: readonly Market[];
  counter: Counter;
}) {
  return (
    <ul className="space-y-3">
      {markets.map((market) => {
        const sides = lines
          .filter((l) => l.market === market)
          .sort((x, y) => Number(x.pick === 'no' || x.pick.startsWith('under')) - Number(y.pick === 'no' || y.pick.startsWith('under')));
        if (!sides.length) return null;
        const record = market === 'season_high' || market === 'week_high' ? sides[0].line : null;
        const title = MARKET_TITLES[market];
        const laddered = (WEEK_LADDERS as readonly string[]).includes(market);
        return (
          <li key={market} className="rounded-xl bg-card p-3" data-question={market}>
            <h3 className="mb-2 text-sm font-bold leading-snug">
              {title}
              {record !== null && (
                <span className="block text-xs font-normal text-muted">Has to beat {record.toFixed(2)}</span>
              )}
              {HINTS[market] && <span className="block text-xs font-normal text-muted">{HINTS[market]}</span>}
            </h3>
            <div className="space-y-2">
              {(laddered
                ? [...new Set(sides.map((l) => l.line))].sort((x, y) => (x ?? 0) - (y ?? 0)).map((n) => sides.filter((l) => l.line === n))
                : [sides]
              ).map((row) => (
                <div key={row[0].key} className="grid grid-cols-2 gap-2" data-number={laddered ? row[0].line : undefined}>
                  {/* Yes and Over always take the left column and No and Under the right, so a side that
                      isn't sold leaves a gap instead of sliding the other button across. */}
                  {([0, 1] as const).map((slot) => {
                    const line = row.find((l) => (l.pick === 'no' || l.pick.startsWith('under') ? 1 : 0) === slot);
                    return line ? (
                      <PriceButton
                        key={line.key}
                        line={line}
                        label={`${ANSWERS[line.pick.split('|')[0]]}${hasNumber(market) ? ` ${line.line?.toLocaleString('en-US')}` : ''}`}
                        counter={counter}
                        describe={title}
                      />
                    ) : (
                      <span key={slot} aria-hidden data-empty-slot className="rounded-lg border border-dashed border-line/60" />
                    );
                  })}
                </div>
              ))}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

const WEEK_QUESTIONS = [
  'best_score',
  'week_points',
  'lowest_score',
  'closest_game',
  'upsets',
  'biggest_margin',
  'highest_game',
  'high_scores',
  'low_games',
  'blowouts',
  'nailbiter',
  'semis_close',
  'loses_150',
  'two_hundred',
  'week_high',
] as const;

/** Pick any two teams. Both sides are shown, and your own team can be picked first. */
function HeadToHead({
  lines,
  teams,
  counter,
  myTeamId,
}: {
  lines: readonly BoardLine[];
  teams: TeamLookup;
  counter: Counter;
  myTeamId: string | null;
}) {
  const ids = [...new Set(lines.flatMap((l) => l.pick.split('|')))].sort((x, y) => teams[x].name.localeCompare(teams[y].name));
  const [first, setFirst] = useState(() => (myTeamId && ids.includes(myTeamId) ? myTeamId : ids[0]));
  const [second, setSecond] = useState(() => ids.find((id) => id !== first) ?? ids[1]);
  if (ids.length < 2) return null;
  const choose = (which: 'first' | 'second', id: string) => {
    if (which === 'first') {
      setFirst(id);
      if (id === second) setSecond(ids.find((x) => x !== id) ?? id);
    } else {
      setSecond(id);
      if (id === first) setFirst(ids.find((x) => x !== id) ?? id);
    }
  };
  const select = (which: 'first' | 'second', value: string, label: string) => (
    <label className="block text-xs text-muted">
      {label}
      <select
        data-h2h-team={which}
        value={value}
        onChange={(e) => choose(which, e.target.value)}
        className="mt-1 min-h-11 w-full rounded-lg bg-raised px-2 text-sm font-semibold text-ink"
      >
        {ids.map((id) => (
          <option key={id} value={id}>
            {teams[id].name}
          </option>
        ))}
      </select>
    </label>
  );
  const sides: Array<[string, string]> = [
    [first, second],
    [second, first],
  ];
  return (
    <li className="rounded-xl bg-card p-3" data-question="h2h">
      <h3 className="mb-2 text-sm font-bold leading-snug">
        {MARKET_TITLES.h2h}
        <span className="block text-xs font-normal text-muted">Pick two teams. The higher score wins; a tie is refunded.</span>
      </h3>
      <div className="grid grid-cols-2 gap-2">
        {select('first', first, 'Team')}
        {select('second', second, 'Against')}
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2">
        {sides.map(([x, y]) => (
          <PriceButton
            key={`${x}|${y}`}
            line={find(lines, 'h2h', `${x}|${y}`)}
            label={`${teams[x].name} outscores`}
            counter={counter}
            describe={`${teams[x].name} outscores ${teams[y].name}`}
          />
        ))}
      </div>
    </li>
  );
}

export function PropsBoard({
  lines,
  week,
  teams,
  counter,
  cap,
  myTeamId = null,
}: {
  lines: readonly BoardLine[];
  week: number;
  teams: TeamLookup;
  counter: Counter;
  cap: number;
  myTeamId?: string | null;
}) {
  const scorers = (market: Market) => lines.filter((l) => l.market === market);
  const questions = lines.some((l) => (WEEK_QUESTIONS as readonly string[]).includes(l.market));
  if (!questions && !scorers('top_scorer').length && !scorers('h2h').length) {
    return <p className="text-sm text-muted">No props this week.</p>;
  }
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted">
        Week {week} only. ${cap} max on each.
      </p>
      <Questions lines={lines} markets={WEEK_QUESTIONS} counter={counter} />
      {scorers('h2h').length > 0 && (
        <ul>
          <HeadToHead lines={scorers('h2h')} teams={teams} counter={counter} myTeamId={myTeamId} />
        </ul>
      )}
      <TeamList title="Highest scorer" lines={scorers('top_scorer')} teams={teams} counter={counter} collapse />
      <TeamList title="Lowest scorer" lines={scorers('low_scorer')} teams={teams} counter={counter} collapse />
      <TeamList
        title={MARKET_TITLES.best_loser}
        hint="The most points scored by a team that lost. A tie pays every team in it."
        lines={scorers('best_loser')}
        teams={teams}
        counter={counter}
        collapse
      />
    </div>
  );
}

type Future = (typeof FUTURE_MARKETS)[number] | (typeof SEASON_MARKETS)[number] | 'specials';

const CHIPS: Record<Future, { chip: string; title: string }> = {
  champion: { chip: 'Champion', title: 'To win the league' },
  specials: { chip: 'Specials', title: 'Season specials' },
  matchup: { chip: 'Matchup', title: 'Exact title matchup' },
  bracket_winner: { chip: 'Wonk Bracket', title: 'Wonk Bracket winner' },
  top_seed: { chip: '#1 seed', title: 'To finish as the #1 seed' },
  points_leader: { chip: 'Points', title: 'Most regular-season points' },
  final: { chip: 'Title game', title: 'To reach the title game' },
  playoffs: { chip: 'Playoffs', title: 'To make the playoffs' },
  bye: { chip: 'Bye', title: 'To get a first-round bye' },
  consolation: { chip: 'Consolation', title: 'To win the consolation bracket' },
  mile: { chip: 'The mile', title: 'To run the beer / hot dog mile' },
  season_wins: { chip: 'Win totals', title: 'Regular-season wins, over or under' },
  season_rank: { chip: 'Standing', title: 'Final standing, over or under' },
  season_finish: { chip: 'Exact finish', title: 'Exact finish in the standings' },
  record_leader: { chip: 'Best record', title: 'Best regular-season record' },
  biggest_mover: { chip: 'Biggest mover', title: 'Biggest mover, regular season to final finish' },
};

/** The futures, gathered into a few groups. A market the book doesn't offer drops out of its group. */
const FUTURE_GROUPS: ReadonlyArray<{ id: string; label: string; markets: readonly Future[] }> = [
  { id: 'title', label: 'Title', markets: ['champion', 'matchup', 'final', 'consolation', 'mile', 'bracket_winner'] },
  { id: 'playoffs', label: 'Playoffs', markets: ['playoffs', 'bye', 'top_seed'] },
  { id: 'season', label: 'Season', markets: ['season_wins', 'season_rank', 'season_finish', 'record_leader', 'points_leader', 'biggest_mover'] },
  { id: 'specials', label: 'Specials', markets: ['specials'] },
];

/** How each season-long market is graded. A bet on a team that never reaches the event loses: nothing is voided. */
const RULES: Record<Future, string> = {
  champion: 'Wins if the team wins the title game.',
  final: 'Wins if the team plays in the title game.',
  matchup: 'Wins if exactly these two teams play in the title game.',
  bracket_winner: 'Wins if this manager’s bracket finishes first in the Wonk Bracket challenge (the title game’s total breaks a tie on points). An exact tie for first is a push.',
  top_seed: 'Wins if the team finishes as the #1 seed.',
  points_leader: 'Wins if the team scores the most points in the regular season.',
  playoffs: 'Wins if the team finishes in the top 6.',
  bye: 'Wins if the team finishes in the top 2.',
  consolation: 'Wins if the team wins the consolation final.',
  mile: 'Wins if the team loses the consolation fifth-place game (the beer / hot dog mile).',
  season_wins: 'Wins over the regular season. A tie counts as half a win.',
  season_rank: 'Place in the regular-season standings: record first, then points.',
  season_finish: 'Wins if the team lands in exactly that place in the standings.',
  record_leader: 'Wins if the team has the best regular-season record. A tie at the top pays every team in it.',
  biggest_mover: 'Wins if the team moves the most places, up or down, from its regular-season finish to its final finish. A tie pays every team in it.',
  specials: 'Yes on a new season high wins as soon as a score tops it. The rest settle on the final standings.',
};

/** One row a team, with an over and an under on its own number. */
function TeamNumbers({
  market,
  title,
  hint,
  lines,
  teams,
  counter,
}: {
  market: 'season_wins' | 'season_rank';
  title: string;
  hint: string;
  lines: readonly BoardLine[];
  teams: TeamLookup;
  counter: Counter;
}) {
  const ids = [...new Set(lines.map((l) => l.pick.split('|')[0]))].sort((x, y) => teams[x].name.localeCompare(teams[y].name));
  const label = (line: BoardLine, way: 'over' | 'under') => {
    const number = line.line ?? 0;
    if (market === 'season_wins') return `${way === 'over' ? 'Over' : 'Under'} ${number}`;
    return way === 'over' ? `${ordinal(Math.ceil(number))} or worse` : `${ordinal(Math.floor(number))} or better`;
  };
  return (
    <Section>
      <Heading title={title} hint={hint} />
      <ul data-season-list={market}>
        {ids.map((id) => {
          const over = find(lines, market, `${id}|over`);
          const under = find(lines, market, `${id}|under`);
          const shown = over ?? under;
          return (
            <li key={id} className="grid grid-cols-[minmax(0,1fr)_5.75rem_5.75rem] items-center gap-2 border-t border-line py-1.5">
              <span className="text-sm font-semibold leading-tight">{teams[id].name}</span>
              <PriceButton line={over} label={shown && over ? label(over, 'over') : undefined} counter={counter} describe={`${teams[id].name} ${title} over`} />
              <PriceButton line={under} label={shown && under ? label(under, 'under') : undefined} counter={counter} describe={`${teams[id].name} ${title} under`} />
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

/** Each team's likeliest places in the standings. */
function ExactFinish({
  title,
  hint,
  lines,
  teams,
  counter,
}: {
  title: string;
  hint: string;
  lines: readonly BoardLine[];
  teams: TeamLookup;
  counter: Counter;
}) {
  const ids = [...new Set(lines.map((l) => l.pick.split('|')[0]))].sort((x, y) => teams[x].name.localeCompare(teams[y].name));
  return (
    <Section>
      <Heading title={title} hint={hint} />
      <ul data-season-list="season_finish">
        {ids.map((id) => (
          <li key={id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-t border-line py-1.5">
            <span className="text-sm font-semibold leading-tight">{teams[id].name}</span>
            <span className="flex gap-2">
              {lines
                .filter((l) => l.pick.split('|')[0] === id)
                .sort((x, y) => Number(x.pick.split('|')[1]) - Number(y.pick.split('|')[1]))
                .map((l) => (
                  <span key={l.key} className="w-[4.75rem]">
                    <PriceButton line={l} label={ordinal(Number(l.pick.split('|')[1]))} counter={counter} describe={`${teams[id].name} finishes ${l.pick.split('|')[1]}`} />
                  </span>
                ))}
            </span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

const FUTURES_RULES = 'A team that misses the event loses the bet; nothing is refunded.';

export function FuturesBoard({
  lines,
  teams,
  counter,
  cap,
}: {
  lines: readonly BoardLine[];
  teams: TeamLookup;
  counter: Counter;
  cap: number;
}) {
  const [chosen, setChosen] = useState<Future>('champion');
  const hasSpecials = lines.some((l) => (SPECIAL_MARKETS as readonly string[]).includes(l.market));
  const teamMarkets: Future[] = [...FUTURE_MARKETS, ...SEASON_MARKETS].filter((m) => lines.some((l) => l.market === m));
  // Specials sit second, right after the champion.
  const offered: Future[] = hasSpecials ? [...teamMarkets.slice(0, 1), 'specials', ...teamMarkets.slice(1)] : teamMarkets;
  const market = offered.includes(chosen) ? chosen : (offered[0] ?? 'champion');
  const groups = FUTURE_GROUPS.map((g) => ({ ...g, markets: g.markets.filter((m) => offered.includes(m)) })).filter(
    (g) => g.markets.length > 0,
  );
  const group = groups.find((g) => g.markets.includes(market)) ?? groups[0];
  return (
    <div className="space-y-4">
      {/* Fourteen chips in one row was a wall. Four groups on top, and the markets inside the open group below. */}
      <div role="group" aria-label="Futures group" className="grid gap-1 rounded-lg bg-raised p-1" style={{ gridTemplateColumns: `repeat(${groups.length}, minmax(0, 1fr))` }} data-future-groups>
        {groups.map((g) => (
          <button
            key={g.id}
            type="button"
            data-future-group={g.id}
            aria-pressed={g.id === group.id}
            onClick={() => setChosen(g.markets[0])}
            className={`min-h-9 rounded-md text-sm font-semibold ${g.id === group.id ? 'bg-accent text-page' : 'text-ink'}`}
          >
            {g.label}
          </button>
        ))}
      </div>
      {group.markets.length > 1 && (
        <div role="group" aria-label="Futures market" className="flex flex-wrap gap-2">
          {group.markets.map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={m === market}
              onClick={() => setChosen(m)}
              className={`min-h-9 rounded-full px-3.5 text-sm font-semibold ${
                m === market ? 'bg-accent text-page' : 'bg-raised text-ink'
              }`}
            >
              {CHIPS[m].chip}
            </button>
          ))}
        </div>
      )}
      {market === 'specials' ? (
        <Section>
          <Heading title={CHIPS.specials.title} hint={`$${cap} max on each question. ${RULES.specials} ${FUTURES_RULES}`} />
          <Questions lines={lines} markets={SPECIAL_MARKETS} counter={counter} />
        </Section>
      ) : market === 'season_wins' || market === 'season_rank' ? (
        <TeamNumbers
          key={market}
          market={market}
          title={CHIPS[market].title}
          hint={`$${cap} max on each team. ${RULES[market]}`}
          lines={lines.filter((l) => l.market === market)}
          teams={teams}
          counter={counter}
        />
      ) : market === 'season_finish' ? (
        <ExactFinish
          key={market}
          title={CHIPS[market].title}
          hint={`$${cap} max on each team. ${RULES[market]}`}
          lines={lines.filter((l) => l.market === market)}
          teams={teams}
          counter={counter}
        />
      ) : (
        <TeamList
          key={market}
          title={CHIPS[market].title}
          hint={`$${cap} max on each. ${RULES[market]} ${FUTURES_RULES}`}
          lines={lines.filter((l) => l.market === market)}
          teams={teams}
          counter={counter}
        />
      )}
    </div>
  );
}
