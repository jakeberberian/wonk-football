'use client';

import { Fragment, useState } from 'react';
import {
  describeBet,
  perBetCap,
  usedBoost,
  type Bet,
  type BookSettings,
  FUTURE_MARKETS,
  GAME_EXTRA_MARKETS,
  MARGIN_BANDS,
  MARGIN_WORDS,
  MARKET_TITLES,
  SPECIAL_MARKETS,
  type BoardLine,
  type Market,
} from '../../lib/book';
import { formatRecord } from '../../lib/format';
import { formatLine } from '../../lib/odds';
import type { TeamRecord } from '../../lib/simulator';
import type { Game } from '../../lib/types';
import { Heading, Section, Versus, type TeamLookup } from '../ui';
import { PriceButton, type Counter } from './parts';

const find = (lines: readonly BoardLine[], market: Market, pick: string, gameId: string | null = null) =>
  lines.find((l) => l.market === market && l.pick === pick && l.gameId === gameId);

/** The commissioner's pick for the week: one line at a boosted price, one bet each. */
export function BetOfTheWeek({
  lines,
  week,
  games,
  teams,
  counter,
  settings,
  bets,
}: {
  lines: readonly BoardLine[];
  week: number;
  games: readonly Game[];
  teams: TeamLookup;
  counter: Counter;
  settings: BookSettings;
  bets: readonly Bet[] | undefined;
}) {
  const line = lines.find((l) => l.boost !== undefined);
  if (!line) return null;
  const { title, detail } = describeBet(line, week, games, (id) => teams[id].name);
  const used = bets ? usedBoost(bets, week) : false;
  return (
    <div data-botw className="rounded-xl border border-accent/60 bg-card p-3">
      <p className="text-sm font-extrabold text-accent">Bet of the week</p>
      <div className="mt-2 grid grid-cols-[minmax(0,1fr)_5.5rem] items-center gap-3">
        <div className="min-w-0">
          <p className="font-bold leading-tight">{title}</p>
          <p className="text-xs text-muted">{detail}</p>
        </div>
        <PriceButton line={line} counter={counter} describe="Bet of the week" />
      </div>
      <p className="mt-2 text-xs text-muted">
        Wins {line.boost}% more than the regular price. One bet each, up to ${perBetCap(line, settings)}.
        {used ? ' You’ve used yours.' : ''}
      </p>
    </div>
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
  const heading = 'mb-1 text-sm font-bold';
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
        <div className="space-y-4 pb-1 pt-1">
          <section data-more-totals>
            <h3 className={heading}>Team totals</h3>
            {[a, b].map((id) => (
              <div key={id} className="grid grid-cols-[minmax(0,1fr)_5.5rem_5.5rem] items-center gap-1.5 py-0.5">
                <span className="line-clamp-2 text-sm leading-tight">{teams[id].name}</span>
                {(['over', 'under'] as const).map((way) => {
                  const line = at('team_total', `${id}|${way}`);
                  return (
                    <PriceButton
                      key={way}
                      line={line}
                      counter={counter}
                      label={line ? `${way === 'over' ? 'O' : 'U'} ${line.line}` : undefined}
                      describe={`${teams[id].name} ${way} ${line?.line ?? ''} points`}
                    />
                  );
                })}
              </div>
            ))}
          </section>

          {spreads.length > 0 && (
            <section data-more-spreads>
              <h3 className={heading}>Alternate spread</h3>
              <div className={`${head} ${cols2}`}>
                <span className="truncate">{nameA}</span>
                <span className="truncate">{nameB}</span>
              </div>
              {spreads.map((n) => (
                <div key={n} className={`grid ${cols2} gap-1.5 py-0.5`}>
                  {[
                    { id: a, number: n },
                    { id: b, number: -n },
                  ].map(({ id, number }) => {
                    const line = at('alt_spread', `${id}|${number}`);
                    return (
                      <PriceButton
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
                <div key={n} className={`grid ${cols2} gap-1.5 py-0.5`}>
                  {(['over', 'under'] as const).map((way) => (
                    <PriceButton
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
const WEEK_NUMBERS = ['week_points', 'lowest_score', 'closest_game', 'upsets'] as const;
const HINTS: Partial<Record<Market, string>> = {
  week_points: 'All 12 scores added together.',
  lowest_score: 'The lowest single score of the week.',
  closest_game: 'The smallest gap between two teams in any game.',
  upsets: 'An underdog is the team with the plus spread.',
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
          .sort((x, y) => Number(x.pick === 'no' || x.pick === 'under') - Number(y.pick === 'no' || y.pick === 'under'));
        if (!sides.length) return null;
        const record = market === 'season_high' || market === 'week_high' ? sides[0].line : null;
        const title = MARKET_TITLES[market];
        return (
          <li key={market} className="rounded-xl bg-card p-3" data-question={market}>
            <h3 className="mb-2 text-sm font-bold leading-snug">
              {title}
              {record !== null && (
                <span className="block text-xs font-normal text-muted">Has to beat {record.toFixed(2)}</span>
              )}
              {HINTS[market] && <span className="block text-xs font-normal text-muted">{HINTS[market]}</span>}
            </h3>
            <div className="grid grid-cols-2 gap-2">
              {sides.map((line) => (
                <PriceButton
                  key={line.key}
                  line={line}
                  label={`${ANSWERS[line.pick]}${hasNumber(market) ? ` ${line.line?.toLocaleString('en-US')}` : ''}`}
                  counter={counter}
                  describe={title}
                />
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
  'nailbiter',
  'loses_150',
  'two_hundred',
  'week_high',
] as const;

export function PropsBoard({
  lines,
  week,
  teams,
  counter,
  cap,
}: {
  lines: readonly BoardLine[];
  week: number;
  teams: TeamLookup;
  counter: Counter;
  cap: number;
}) {
  const scorers = (market: Market) => lines.filter((l) => l.market === market);
  const questions = lines.some((l) => (WEEK_QUESTIONS as readonly string[]).includes(l.market));
  if (!questions && !scorers('top_scorer').length) {
    return <p className="text-sm text-muted">No props this week.</p>;
  }
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted">
        Week {week} only. ${cap} max on each.
      </p>
      <Questions lines={lines} markets={WEEK_QUESTIONS} counter={counter} />
      <TeamList title="Highest scorer" lines={scorers('top_scorer')} teams={teams} counter={counter} collapse />
      <TeamList title="Lowest scorer" lines={scorers('low_scorer')} teams={teams} counter={counter} collapse />
    </div>
  );
}

type Future = (typeof FUTURE_MARKETS)[number] | 'specials';

const CHIPS: Record<Future, { chip: string; title: string }> = {
  champion: { chip: 'Champion', title: 'To win the league' },
  specials: { chip: 'Specials', title: 'Season specials' },
  matchup: { chip: 'Matchup', title: 'Exact title matchup' },
  top_seed: { chip: '#1 seed', title: 'To finish as the #1 seed' },
  points_leader: { chip: 'Points', title: 'Most regular-season points' },
  final: { chip: 'Title game', title: 'To reach the title game' },
  playoffs: { chip: 'Playoffs', title: 'To make the playoffs' },
  bye: { chip: 'Bye', title: 'To get a first-round bye' },
  consolation: { chip: 'Consolation', title: 'To win the consolation bracket' },
  mile: { chip: 'The mile', title: 'To run the beer / hot dog mile' },
};

/** How each season-long market is graded. A bet on a team that never reaches the event loses: nothing is voided. */
const RULES: Record<Future, string> = {
  champion: 'Wins if the team wins the title game. A team that misses the playoffs, or loses along the way, loses the bet.',
  final: 'Wins if the team plays in the title game, win or lose. A team that never gets there loses the bet.',
  matchup:
    'Wins if exactly these two teams play in the title game, in either order. Any other matchup loses the bet.',
  top_seed: 'Wins if the team finishes the regular season as the #1 seed.',
  points_leader: 'Wins if the team scores the most points in the regular season.',
  playoffs: 'Wins if the team finishes in the top 6 of the regular-season standings.',
  bye: 'Wins if the team finishes in the top 2 and gets a first-round bye.',
  consolation:
    'Wins if the team wins the consolation final. A team that makes the playoffs never plays in it, so the bet loses. Bets are never voided or refunded when a team makes the winners bracket.',
  mile: 'Wins if the team loses the consolation fifth-place game, the beer / hot dog mile. A team that isn’t in that game loses the bet.',
  specials:
    'Yes on a new season high wins the moment a score tops it. No waits for the end of the season. The other questions are decided by the final standings and the title game.',
};

const FUTURES_RULES =
  'Prices are set before anyone knows who makes it, so a bet is never voided or refunded because a team misses the event. A tie in the deciding game leaves bets open until there’s a winner. Futures can’t be cashed out unless the commissioner opens one up.';

export function FuturesBoard({
  lines,
  teams,
  counter,
  caps,
}: {
  lines: readonly BoardLine[];
  teams: TeamLookup;
  counter: Counter;
  caps: { core: number; prop: number };
}) {
  const [chosen, setChosen] = useState<Future>('champion');
  const hasSpecials = lines.some((l) => (SPECIAL_MARKETS as readonly string[]).includes(l.market));
  const teamMarkets: Future[] = FUTURE_MARKETS.filter((m) => lines.some((l) => l.market === m));
  // Specials sit second, right after the champion.
  const offered: Future[] = hasSpecials ? [...teamMarkets.slice(0, 1), 'specials', ...teamMarkets.slice(1)] : teamMarkets;
  const market = offered.includes(chosen) ? chosen : (offered[0] ?? 'champion');
  return (
    <div className="space-y-4">
      <div role="group" aria-label="Futures market" className="flex flex-wrap gap-2">
        {offered.map((m) => (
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
      {market === 'specials' ? (
        <Section>
          <Heading title={CHIPS.specials.title} hint={`$${caps.prop} max on each question. ${RULES.specials} ${FUTURES_RULES}`} />
          <Questions lines={lines} markets={SPECIAL_MARKETS} counter={counter} />
        </Section>
      ) : (
        <TeamList
          key={market}
          title={CHIPS[market].title}
          hint={`$${market === 'champion' ? caps.core : caps.prop} max on each. ${RULES[market]} ${FUTURES_RULES} Anything not listed isn’t on offer.`}
          lines={lines.filter((l) => l.market === market)}
          teams={teams}
          counter={counter}
        />
      )}
    </div>
  );
}
