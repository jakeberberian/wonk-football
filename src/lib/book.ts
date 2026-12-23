/**
 * The sportsbook's markets: how a board of prices is built, and how a bet is
 * described. Money is play money. The database enforces every rule when a bet is
 * placed (supabase/book.sql); the checks here only help the screen explain them.
 */
import {
  americanOdds,
  formatPrice,
  LONGEST_FUTURE_PRICE,
  LONGEST_PRICE,
  pricesLongerThan,
  formatLine,
  futureImplied,
  gameImplied,
  gameLines,
  halfPoint,
  MAX_IMPLIED,
  MAX_PROP_IMPLIED,
  PARLAY,
  propImplied,
  TWO_RESULT_EDGE,
  scorerImplied,
} from './odds';
import { bracketWinnerChances, type BracketContext } from './bracketOdds';
import { REGULAR_SEASON_WEEKS, STARTERS } from './rules';
import { DEFAULT_SEED, normalCdf, Rng, type GameModel, type SimulationResult } from './simulator';
import type { Game } from './types';

/** The longest price on the underdog of a lopsided game, whose favourite is pulled. Kept short so it stays fun and cheap to the book. */
export const LONGEST_LOPSIDED_UNDERDOG = 2_000;
/** A game within this many points counts as a nail-biter. Also in book.sql. */
export const NAILBITER_MARGIN = 5;
/** A game decided by at least this many points is a blowout. */
export const BLOWOUT_MARGIN = 30;
/** Both semifinals decided by less than this many points. Also in book.sql. */
export const SEMIS_CLOSE_MARGIN = 10;
/** Draws used for the one-week props. */
export const WEEK_DRAWS = 40_000;
/** How many title game pairings are listed. */
export const MATCHUPS_OFFERED = 10;

export const GAME_MARKETS = ['moneyline', 'spread', 'total'] as const;
/** More bets on a single game. Never part of a parlay. */
export const GAME_EXTRA_MARKETS = ['team_total', 'alt_spread', 'alt_total', 'margin'] as const;
export const WEEK_MARKETS = [
  'top_scorer',
  'low_scorer',
  'best_score',
  'nailbiter',
  'two_hundred',
  'loses_150',
  'week_high',
  'week_points',
  'lowest_score',
  'closest_game',
  'upsets',
  'h2h',
  'best_loser',
  'biggest_margin',
  'highest_game',
  'high_scores',
  'low_games',
  'blowouts',
  'semis_close',
] as const;
/** "Pick a team" futures, plus the exact title matchup. */
export const FUTURE_MARKETS = [
  'champion',
  'final',
  'matchup',
  'bracket_winner',
  'playoffs',
  'top_seed',
  'bye',
  'points_leader',
  'consolation',
  'mile',
] as const;
/** Standings bets, settled when the regular season ends. */
export const SEASON_MARKETS = ['season_wins', 'season_rank', 'season_finish', 'record_leader', 'biggest_mover'] as const;
/** Yes-or-no questions about the rest of the season. */
export const SPECIAL_MARKETS = [
  'season_high',
  'cut_on_points',
  'eight_wins_out',
  'top_seed_title',
  'low_seed_title',
  'no_bye_final',
] as const;
export type Market =
  | (typeof GAME_MARKETS)[number]
  | (typeof GAME_EXTRA_MARKETS)[number]
  | (typeof WEEK_MARKETS)[number]
  | (typeof FUTURE_MARKETS)[number]
  | (typeof SEASON_MARKETS)[number]
  | (typeof SPECIAL_MARKETS)[number];

/** Score marks for the weekly props. Both are also in book.sql. */
export const BIG_SCORE = 200;
export const BIG_LOSS = 150;

export const MARKET_TITLES: Record<Market, string> = {
  moneyline: 'Moneyline',
  spread: 'Spread',
  total: 'Total',
  top_scorer: 'Highest scorer',
  low_scorer: 'Lowest scorer',
  best_score: 'Best score of the week',
  nailbiter: `Any game decided by under ${NAILBITER_MARGIN} points`,
  two_hundred: `Anyone scores ${BIG_SCORE} or more`,
  loses_150: `A team scores ${BIG_LOSS}+ and still loses`,
  week_high: 'New season high score this week',
  season_high: 'New season high score before the season ends',
  cut_on_points: 'The last playoff spot is decided on total points',
  eight_wins_out: 'A team with 8 or more wins misses the playoffs',
  top_seed_title: 'The #1 seed wins the title',
  low_seed_title: 'The 5 or 6 seed wins the title',
  no_bye_final: 'Neither bye team reaches the title game',
  champion: 'Champion',
  final: 'Title game',
  matchup: 'Exact title matchup',
  bracket_winner: 'Wonk Bracket winner',
  top_seed: '#1 seed',
  points_leader: 'Most regular-season points',
  playoffs: 'Playoffs',
  bye: 'First-round bye',
  consolation: 'Consolation winner',
  mile: 'Beer / hot dog mile',
  team_total: 'Team total',
  alt_spread: 'Alternate spread',
  alt_total: 'Alternate total',
  margin: 'Winning margin',
  week_points: 'Total points, every team combined',
  lowest_score: 'Lowest score of the week',
  closest_game: 'Closest game of the week (points apart)',
  upsets: 'Underdogs that win',
  h2h: 'Head to head',
  best_loser: 'Highest-scoring loser',
  biggest_margin: 'Biggest blowout of the week (points apart)',
  highest_game: 'Highest-scoring game of the week (both teams added)',
  high_scores: `Teams that score ${BIG_LOSS} or more`,
  low_games: 'Lowest-scoring game of the week (both teams added)',
  blowouts: `Games decided by ${BLOWOUT_MARGIN} or more`,
  semis_close: `Both semifinals decided by under ${SEMIS_CLOSE_MARGIN} points`,
  season_wins: 'Regular-season wins',
  season_rank: 'Final standing',
  season_finish: 'Exact finish in the standings',
  record_leader: 'Best regular-season record',
  biggest_mover: 'Biggest mover: regular season to final finish',
};

/** How far each alternate line sits from the main one, and the winning-margin cut points. Also in book.sql. */
export const ALT_SPREAD_STEPS = [-9, -6, -3, 3, 6, 9] as const;
export const ALT_TOTAL_STEPS = [-18, -12, -6, 6, 12, 18] as const;
/** Team totals: the main number, then a few above and below it. */
export const TEAM_TOTAL_STEPS = [-8, -4, 4, 8] as const;
export const MARGIN_BREAKS = [10, 25] as const;
export type MarginBand = 'under10' | '10to25' | '25plus';
export const MARGIN_BANDS: readonly MarginBand[] = ['under10', '10to25', '25plus'];
export const MARGIN_WORDS: Record<MarginBand, string> = {
  under10: 'under 10',
  '10to25': '10 to 25',
  '25plus': '25 or more',
};

export interface BoardLine {
  /** `market:gameId:pick`, with an empty gameId outside game markets. */
  key: string;
  market: Market;
  gameId: string | null;
  /** A team id, two ids joined by "|" for a matchup, or over/under, or yes/no. */
  pick: string;
  line: number | null;
  /** American odds, house edge included. */
  price: number;
  /** The model's own chance this pick wins at its number. Kept apart from the price and never posted to bettors. */
  fair?: number;
  /** The posted price and number, present only once the betting has moved them. */
  open?: number;
  openLine?: number;
  /** The book is taking no more on this line right now. */
  suspended?: boolean;
  /** Why it is down, in words for a bettor. */
  why?: string;
  /** The most that can still be bet on this line. Only present when it is under the usual limit. */
  room?: number;
  /** What the line pays with the weekly boost token. Only on lines a boost can be used on. */
  boostPrice?: number;
  /** How many percent bigger the profit is with the boost. */
  boostPct?: number;
  /** The most a boosted bet can be. */
  boostMax?: number;
}

export type BetResult = 'open' | 'won' | 'lost' | 'void' | 'cashed';

/** What the book will pay to buy an open bet back, or why it won't. */
export interface CashoutOffer {
  /** Wonk Bucks paid now. Absent when there is no offer. */
  offer?: number;
  /** What the bet is worth before the margin. */
  value?: number;
  margin?: number;
  reason?: string;
}

export interface ParlayLeg {
  market: Market;
  gameId: string;
  pick: string;
  line: number | null;
  price: number;
  result: BetResult;
}

export interface Bet {
  id: number;
  teamId: string;
  week: number;
  market: Market | 'parlay';
  gameId: string | null;
  pick: string;
  line: number | null;
  price: number;
  /** Only on parlays. */
  legs?: ParlayLeg[] | null;
  stake: number;
  placedAt: string;
  result: BetResult;
  /** Paid back so far, stake included. */
  paid: number;
  /** What a win returns, stake included. */
  returns: number;
  /** Only on open bets: the offer to sell it back right now. */
  cashout?: CashoutOffer | null;
  cashedAt?: string | null;
  /** Taken at the Bet of the Week price. */
  boosted?: boolean;
  /** A free parlay: the house paid the stake, so a win pays the profit only. */
  free?: boolean;
}

/** What a bet cost the bettor: nothing for a free bet. */
export const betCost = (b: Pick<Bet, 'stake' | 'free'>): number => (b.free ? 0 : b.stake);

/** What a settled bet did to the bankroll. */
export const betNet = (b: Pick<Bet, 'stake' | 'free' | 'paid'>): number => b.paid - betCost(b);

export interface LeaderRow {
  teamId: string;
  /** Bankroll, counting open bets at what was staked. */
  total: number;
  open: number;
  won: number;
  lost: number;
  cashed?: number;
  /** Bets placed, not counting any the commissioner cancelled. One makes a team prize-eligible. */
  placed: number;
}

export interface BookSettings {
  commissioner: string;
  bankroll: number;
  maxStake: number;
  /** Weekly props and a game's extra bets. */
  maxPropStake: number;
  /** Season-long bets, the champion included. Defaults to $100. */
  maxFutureStake?: number;
  /** Total allowed on parlays each week. */
  maxParlayStake: number;
  risk?: {
    enabled?: boolean;
    /** Line keys the commissioner has taken down. */
    hold?: string[];
    /** Games taken down whole (every line in them), and 'week' for the weekly props. */
    holdGames?: string[];
    /** Line keys kept up past the automatic rules. */
    release?: string[];
  };
  /** The weekly boost token: on or off, how much bigger the profit is, and the most one boosted bet can be. */
  boost?: { enabled?: boolean; pct?: number; maxStake?: number };
  /** The weekly free parlay: one a week, a fixed stake the house pays, a win pays the profit only. */
  freeParlay?: { enabled?: boolean; stake?: number; minLegs?: number };
  cashout?: {
    enabled?: boolean;
    /** Season-long line keys the commissioner is buying back. */
    futures?: string[];
    /** Every season-long bet can be sold back, at the model's price. */
    futuresAll?: boolean;
    /** Share kept before the week's first kickoff. */
    margin?: number;
    /** Share kept once any game of the week has started. */
    liveMargin?: number;
    minAgeMinutes?: number;
  };
}

export interface BookState {
  settings: BookSettings;
  now: string;
  nextWeek: number | null;
  nextClosesAt: string | null;
  board: {
    id: number;
    week: number;
    lines: BoardLine[];
    postedAt: string;
    closesAt: string;
    open: boolean;
    /** True once any game has changed since these were posted. */
    stale: boolean;
  } | null;
  claimed: string[];
  leaderboard: LeaderRow[];
  /** Everyone's bets from boards that have closed. */
  revealed: Bet[];
  me: { teamId: string; commissioner: boolean; available: number; bets: Bet[] } | null;
}

/** One row of the commissioner's People list. */
export interface AdminPerson {
  teamId: string;
  claimed: boolean;
  claimedAt: string | null;
  lastLoginAt: string | null;
  lastSeenAt: string | null;
  logins: number;
  devices: number;
  locked: boolean;
  /** Bets placed, not counting any the commissioner cancelled. */
  bets: number;
  /** Of those, how many are still open. */
  open: number;
}

/** Open single bets on one pick, summed. Never says who bet. */
export interface ExposurePick {
  week: number;
  market: Market;
  gameId: string | null;
  line: number | null;
  pick: string;
  bets: number;
  stake: number;
  /** Paid out, stake included, if this pick wins. */
  returns: number;
  /** Who has money on it, oldest bet first. */
  who: Array<{ teamId: string; stake: number; price: number; decimal: number; line: number | null; at: string }>;
}

export interface ExposureParlays {
  bets: number;
  stake: number;
  /** Paid out, stake included, if every parlay hits. */
  returns: number;
  who: Array<{
    teamId: string;
    stake: number;
    price: number;
    decimal: number;
    legs: number;
    /** Each leg as taken. Older rows may be missing this. */
    legList?: Array<{ key: string; market: Market; gameId: string; pick: string; line: number | null; price: number }>;
    at: string;
  }>;
}

/** One change to a price or number, as logged. */
export interface OddsLogRow {
  id: number;
  at: string;
  week: number;
  key: string;
  market: Market;
  gameId: string | null;
  pick: string;
  line: number | null;
  price: number;
  decimal: number;
  postedLine: number | null;
  postedPrice: number;
  postedDecimal: number;
  reason: 'bet' | 'parlay' | 'void' | 'cashout' | 'posted';
}

/** One row of the BetFact view, as the commissioner downloads it. */
export interface BetFactRow {
  bet_id: number;
  placed_at: string;
  week: number;
  team_id: string;
  manager: string;
  team_name: string;
  market: Market | 'parlay';
  is_parlay: boolean;
  legs: number | null;
  game_id: string | null;
  matchup: string | null;
  pick: string;
  line: number | null;
  price: number;
  decimal_price: number;
  implied_chance: number;
  posted_price: number | null;
  posted_line: number | null;
  stake: number;
  to_win: number;
  returns: number;
  result: BetResult;
  paid: number | null;
  net: number | null;
  voided: boolean;
  cashed_out: number | null;
  cashed_at: string | null;
  cashout_value: number | null;
  cashout_margin: number | null;
  /** A free parlay: the house paid the stake. */
  free?: boolean;
}

const csvCell = (value: unknown): string => {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** The rows as a CSV file's text, columns in the view's order. */
export function betFactCsv(rows: readonly BetFactRow[]): string {
  if (!rows.length) return '';
  const columns = Object.keys(rows[0]) as Array<keyof BetFactRow>;
  return [columns.join(','), ...rows.map((r) => columns.map((c) => csvCell(r[c])).join(','))].join('\n') + '\n';
}

/** Chance a price implies, vig included. */
const impliedChance = (price: number): number => (price < 0 ? -price / (100 - price) : 100 / (price + 100));
/** How much one point of spread or total is worth in chance. Matches book.sql. */
export const POINT_VALUE = 0.012;

export interface SharpRow {
  teamId: string;
  bets: number;
  stake: number;
  /** Average closing line value in points of chance, weighted by stake. Positive beat the market. */
  clv: number;
}

/**
 * Who is beating the current price. A bet's closing line value is how much
 * shorter, or how many points better, the market is now than when it was taken.
 * Bettors who keep getting it are the ones to listen to.
 */
export function sharpness(picks: readonly ExposurePick[], board: readonly BoardLine[]): SharpRow[] {
  const live = new Map(board.map((l) => [l.key, l]));
  const rows = new Map<string, { bets: number; stake: number; weighted: number }>();
  for (const p of picks) {
    const now = live.get(lineKey(p.market, p.gameId, p.pick));
    if (!now) continue;
    for (const w of p.who) {
      let points = 0;
      if (w.line !== null && now.line !== null) {
        if (p.market === 'spread' || (p.market === 'total' && p.pick === 'under')) points = w.line - now.line;
        else if (p.market === 'total') points = now.line - w.line;
      }
      const value = impliedChance(now.price) - impliedChance(w.price) + points * POINT_VALUE;
      const row = rows.get(w.teamId) ?? { bets: 0, stake: 0, weighted: 0 };
      row.bets += 1;
      row.stake += w.stake;
      row.weighted += value * w.stake;
      rows.set(w.teamId, row);
    }
  }
  return [...rows.entries()]
    .map(([teamId, r]) => ({ teamId, bets: r.bets, stake: r.stake, clv: (r.weighted / r.stake) * 100 }))
    .sort((a, b) => b.clv - a.clv);
}

/** One line to price against: every pick on a game or market that settles together. */
export interface ExposureGroup {
  key: string;
  week: number;
  market: Market;
  gameId: string | null;
  line: number | null;
  picks: ExposurePick[];
  handle: number;
  /** The book's result if this pick wins, and the rest lose. Negative is a loss. */
  results: Array<{ pick: string; net: number }>;
  /** The worst of those, never above zero. */
  worst: number;
}

/**
 * Groups open bets that settle against each other. For each pick, the book keeps
 * every stake in the group and pays what that pick's bets return. A group where
 * nothing is owed can still lose nothing, so the worst case stops at zero.
 */
export function groupExposure(picks: readonly ExposurePick[]): ExposureGroup[] {
  const groups = new Map<string, ExposureGroup>();
  for (const p of picks) {
    const key = `${p.week}|${p.market}|${p.gameId ?? ''}|${p.line ?? ''}`;
    let g = groups.get(key);
    if (!g) {
      g = { key, week: p.week, market: p.market, gameId: p.gameId, line: p.line, picks: [], handle: 0, results: [], worst: 0 };
      groups.set(key, g);
    }
    g.picks.push(p);
    g.handle += p.stake;
  }
  for (const g of groups.values()) {
    g.results = g.picks.map((p) => ({ pick: p.pick, net: Math.round((g.handle - p.returns) * 100) / 100 }));
    g.worst = Math.min(0, ...g.results.map((r) => r.net));
  }
  return [...groups.values()].sort((a, b) => a.worst - b.worst || b.handle - a.handle);
}

export const lineKey = (market: Market, gameId: string | null, pick: string): string =>
  `${market}:${gameId ?? ''}:${pick}`;

function makeLine(
  market: Market,
  gameId: string | null,
  pick: string,
  implied: number,
  line: number | null = null,
  cap?: number,
  fair?: number,
): BoardLine {
  const longest =
    cap ??
    ((FUTURE_MARKETS as readonly string[]).includes(market) || (SEASON_MARKETS as readonly string[]).includes(market)
      ? LONGEST_FUTURE_PRICE
      : LONGEST_PRICE);
  const out: BoardLine = { key: lineKey(market, gameId, pick), market, gameId, pick, line, price: americanOdds(implied, longest) };
  if (fair !== undefined && Number.isFinite(fair)) out.fair = Math.round(fair * 1e6) / 1e6;
  return out;
}

export interface WeekOutlook {
  /** Chance each team has the week's highest and lowest score. */
  top: Record<string, number>;
  low: Record<string, number>;
  /** Chance each team is the week's highest-scoring loser. */
  loser: Record<string, number>;
  bestLine: number;
  bestOver: number;
  /** Other numbers on the same questions, each with the chance of going over it. */
  bestLadder: Array<{ line: number; over: number }>;
  pointsLadder: Array<{ line: number; over: number }>;
  lowestLadder: Array<{ line: number; over: number }>;
  nailbiter: number;
  /** Someone reaches BIG_SCORE; a team reaches BIG_LOSS and loses; someone beats `record`. */
  bigScore: number;
  bigLoss: number;
  newHigh: number;
  /** Every team's points added up, the lowest single score, the smallest margin, and how many underdogs win. */
  points: { line: number; over: number };
  lowest: { line: number; over: number };
  closest: { line: number; over: number };
  upsets: { line: number; over: number };
  /** The biggest gap in any game, the most points in any one game, and how many teams reach BIG_LOSS. */
  blowout: { line: number; over: number };
  bigGame: { line: number; over: number };
  highs: { line: number; over: number };
  /** The fewest points in any one game, and how many games are decided by BLOWOUT_MARGIN or more. */
  lowGame: { line: number; over: number };
  routs: { line: number; over: number };
  /** Both semifinals under SEMIS_CLOSE_MARGIN, or null when this week has no pair of semifinals. */
  semisClose: number | null;
}

/** The half point nearest the middle of a sorted sample, and the share of it that lands above. */
function medianLine(sorted: Float64Array): { line: number; over: number } {
  const line = halfPoint(sorted[sorted.length >> 1]);
  let above = 0;
  for (const value of sorted) if (value > line) above++;
  return { line, over: above / sorted.length };
}

/** Quantiles of a sorted sample that give the other numbers on a question: a few below the middle, a few above. */
const LADDER_SPREAD = [0.15, 0.3, 0.7, 0.85] as const;

/** Half-point numbers away from `main`, each with the share of the sample above it. */
function ladderLines(sorted: Float64Array, main: number): Array<{ line: number; over: number }> {
  const seen = new Set<number>([main]);
  const out: Array<{ line: number; over: number }> = [];
  for (const q of LADDER_SPREAD) {
    const line = halfPoint(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]);
    if (seen.has(line)) continue;
    seen.add(line);
    let above = 0;
    for (const value of sorted) if (value > line) above++;
    out.push({ line, over: above / sorted.length });
  }
  return out;
}

/** One week on its own: every score is an independent normal draw. */
export function simulateWeek(
  week: number,
  games: readonly Game[],
  models: Record<string, GameModel>,
  record = Infinity,
  draws = WEEK_DRAWS,
): WeekOutlook {
  const sides = games.flatMap((g) => [
    { id: g.teamAId, ...models[g.id].a },
    { id: g.teamBId, ...models[g.id].b },
  ]);
  const rng = new Rng(DEFAULT_SEED, `book-week-${week}`);
  const top = new Float64Array(sides.length);
  const low = new Float64Array(sides.length);
  const loser = new Float64Array(sides.length);
  const best = new Float64Array(draws);
  const sum = new Float64Array(draws);
  const floor = new Float64Array(draws);
  const gap = new Float64Array(draws);
  const upset = new Float64Array(draws);
  const blow = new Float64Array(draws);
  const duel = new Float64Array(draws);
  const highs = new Float64Array(draws);
  const poor = new Float64Array(draws);
  const rout = new Float64Array(draws);
  const semis = games.flatMap((g, k) => (g.slot === 'playoff-s1' || g.slot === 'playoff-s2' ? [k] : []));
  let semisTight = 0;
  const score = new Float64Array(sides.length);
  let close = 0;
  let bigScore = 0;
  let bigLoss = 0;
  let newHigh = 0;
  for (let d = 0; d < draws; d++) {
    let hi = 0;
    let lo = 0;
    for (let i = 0; i < sides.length; i++) {
      score[i] = sides[i].expectedFinal + sides[i].sigmaRem * rng.normal();
      if (score[i] > score[hi]) hi = i;
      if (score[i] < score[lo]) lo = i;
    }
    top[hi]++;
    low[lo]++;
    best[d] = score[hi];
    floor[d] = score[lo];
    let total = 0;
    for (let i = 0; i < sides.length; i++) total += score[i];
    sum[d] = total;
    if (score[hi] >= BIG_SCORE) bigScore++;
    if (score[hi] > record) newHigh++;
    let bestLoser = -1;
    let tight = false;
    let hardLuck = false;
    let closest = Infinity;
    let upsets = 0;
    let widest = 0;
    let richest = 0;
    let many = 0;
    let leanest = Infinity;
    let routs = 0;
    for (let i = 0; i < sides.length; i += 2) {
      const apart = Math.abs(score[i] - score[i + 1]);
      widest = Math.max(widest, apart);
      richest = Math.max(richest, score[i] + score[i + 1]);
      leanest = Math.min(leanest, score[i] + score[i + 1]);
      if (apart >= BLOWOUT_MARGIN) routs++;
      if (score[i] >= BIG_LOSS) many++;
      if (score[i + 1] >= BIG_LOSS) many++;
      if (apart < NAILBITER_MARGIN) tight = true;
      if (Math.min(score[i], score[i + 1]) >= BIG_LOSS) hardLuck = true;
      closest = Math.min(closest, apart);
      const down = score[i] < score[i + 1] ? i : i + 1;
      if (bestLoser < 0 || score[down] > score[bestLoser]) bestLoser = down;
      // The underdog is the side the model expects to score less.
      const dog = sides[i].expectedFinal < sides[i + 1].expectedFinal ? i : i + 1;
      if (score[dog] > score[dog === i ? i + 1 : i]) upsets++;
    }
    loser[bestLoser]++;
    gap[d] = closest;
    upset[d] = upsets;
    blow[d] = widest;
    duel[d] = richest;
    highs[d] = many;
    poor[d] = leanest;
    rout[d] = routs;
    if (semis.length === 2 && semis.every((k) => Math.abs(score[2 * k] - score[2 * k + 1]) < SEMIS_CLOSE_MARGIN)) semisTight++;
    if (tight) close++;
    if (hardLuck) bigLoss++;
  }
  best.sort();
  sum.sort();
  floor.sort();
  gap.sort();
  upset.sort();
  blow.sort();
  duel.sort();
  poor.sort();
  // A count is whole, so pick the half point that splits the draws closest to even.
  const countLine = (counts: Float64Array, most: number): { line: number; over: number } => {
    let line = 0.5;
    let over = 1;
    for (let k = 0.5; k < most; k++) {
      let above = 0;
      for (const value of counts) if (value > k) above++;
      const share = above / draws;
      if (Math.abs(share - 0.5) < Math.abs(over - 0.5)) {
        line = k;
        over = share;
      }
    }
    return { line, over };
  };
  const upsetCount = countLine(upset, games.length);
  const upsetLine = upsetCount.line;
  const upsetOver = upsetCount.over;
  const bestLine = halfPoint(best[draws >> 1]);
  let above = 0;
  for (const value of best) if (value > bestLine) above++;
  const share = (counts: Float64Array) => Object.fromEntries(sides.map((s, i) => [s.id, counts[i] / draws]));
  return {
    top: share(top),
    low: share(low),
    loser: share(loser),
    bestLine,
    bestOver: above / draws,
    bestLadder: ladderLines(best, bestLine),
    pointsLadder: ladderLines(sum, medianLine(sum).line),
    lowestLadder: ladderLines(floor, medianLine(floor).line),
    nailbiter: close / draws,
    bigScore: bigScore / draws,
    bigLoss: bigLoss / draws,
    newHigh: newHigh / draws,
    points: medianLine(sum),
    lowest: medianLine(floor),
    closest: medianLine(gap),
    upsets: { line: upsetLine, over: upsetOver },
    blowout: medianLine(blow),
    bigGame: medianLine(duel),
    highs: countLine(highs, sides.length),
    lowGame: medianLine(poor),
    routs: countLine(rout, games.length),
    semisClose: semis.length === 2 ? semisTight / draws : null,
  };
}

/** Team scores still to come after `week` starts, for the season-high market. */
const SCORES_LEFT: Record<number, number> = { 13: 52, 14: 40, 15: 28, 16: 20, 17: 8 };

/** What has actually happened so far this season. */
export function scoringHistory(games: readonly Game[]) {
  const finals = games.filter((g) => g.status === 'final');
  const scores = finals.flatMap((g) => [g.scoreA, g.scoreB]);
  const weeks = [...new Set(finals.map((g) => g.week))];
  return {
    count: scores.length,
    high: scores.length ? Math.max(...scores) : 0,
    bigScores: scores.filter((s) => s >= BIG_SCORE).length,
    weeks: weeks.length,
    bigLossWeeks: weeks.filter((w) =>
      finals.some((g) => g.week === w && Math.min(g.scoreA, g.scoreB) >= BIG_LOSS && g.scoreA !== g.scoreB),
    ).length,
  };
}

/**
 * Chance that `next` new scores include a new season high, if they're no
 * different from the `past` ones: the best of all of them is equally likely to be
 * any one. The bell-curve model badly understates big scores, so this is the
 * floor.
 */
export const recordChance = (past: number, next: number): number => next / (past + next);

/** Both sides of a yes/no or over/under prop, or only the unlikely one if the other is too short. */
function twoWay(market: Market, picks: [string, string], p: number, line: number | null): BoardLine[] {
  if (p <= 0 || p >= 1) return [];
  const chances = [p, 1 - p];
  const both = chances.map(propImplied);
  if (Math.max(...both) <= MAX_PROP_IMPLIED) {
    return picks.map((pick, i) => makeLine(market, null, pick, both[i], line, undefined, chances[i]));
  }
  const rare = p < 0.5 ? 0 : 1;
  const implied = futureImplied(chances[rare]);
  return implied <= MAX_PROP_IMPLIED ? [makeLine(market, null, picks[rare], implied, line, undefined, chances[rare])] : [];
}

/** The other numbers on a weekly over/under. Each number is its own pick, `over|line` and `under|line`. */
function ladder(market: Market, rungs: ReadonlyArray<{ line: number; over: number }>): BoardLine[] {
  return rungs.flatMap((r) => twoWay(market, [`over|${r.line}`, `under|${r.line}`], r.over, r.line));
}

/** A long shot only the "yes" side of which is safe to sell. */
function yesOnly(market: Market, p: number, line: number | null = null): BoardLine[] {
  const implied = futureImplied(p);
  return p > 0 && implied <= MAX_PROP_IMPLIED ? [makeLine(market, null, 'yes', implied, line, undefined, p)] : [];
}

/** One side of an extra bet on a game, priced like a game line. Left off if too short or too long a price. */
function extraLine(
  market: Market,
  gameId: string | null,
  pick: string,
  p: number,
  line: number | null,
): BoardLine[] {
  if (!(p > 0 && p < 1)) return [];
  const implied = gameImplied(p);
  if (implied > MAX_PROP_IMPLIED || pricesLongerThan(implied, LONGEST_PRICE)) return [];
  return [makeLine(market, gameId, pick, implied, line, undefined, p)];
}

/** Team totals, alternate spreads and totals, and winning margins for one game. */
function gameExtras(g: Game, model: GameModel): BoardLine[] {
  const odds = gameLines(model);
  const sd = Math.hypot(model.a.sigmaRem, model.b.sigmaRem) || 1e-9;
  const margin = odds.expected.a - odds.expected.b;
  const total = odds.expected.a + odds.expected.b;
  const out: BoardLine[] = [];

  // How many points each team scores.
  for (const [id, team] of [
    [g.teamAId, model.a],
    [g.teamBId, model.b],
  ] as const) {
    const main = halfPoint(team.expectedFinal);
    for (const step of [0, ...TEAM_TOTAL_STEPS]) {
      const line = main + step;
      const over = normalCdf((team.expectedFinal - line) / (team.sigmaRem || 1e-9));
      // The main number keeps the plain pick. Every other number carries its own, so each is a separate line.
      const tail = step === 0 ? '' : `|${line}`;
      out.push(...extraLine('team_total', g.id, `${id}|over${tail}`, over, line));
      out.push(...extraLine('team_total', g.id, `${id}|under${tail}`, 1 - over, line));
    }
  }

  // The main spread, moved a few points each way. Both sides of every number.
  for (const step of ALT_SPREAD_STEPS) {
    const numberA = odds.spread.a + step;
    const cover = normalCdf((margin + numberA) / sd);
    out.push(...extraLine('alt_spread', g.id, `${g.teamAId}|${numberA}`, cover, numberA));
    out.push(...extraLine('alt_spread', g.id, `${g.teamBId}|${-numberA}`, 1 - cover, -numberA));
  }

  for (const step of ALT_TOTAL_STEPS) {
    const line = odds.total.line + step;
    const over = normalCdf((total - line) / sd);
    out.push(...extraLine('alt_total', g.id, `over|${line}`, over, line));
    out.push(...extraLine('alt_total', g.id, `under|${line}`, 1 - over, line));
  }

  // How big a win it is: under 10, 10 to 25, 25 or more. A tie pays nobody.
  const [near, far] = MARGIN_BREAKS;
  for (const [id, lead] of [
    [g.teamAId, margin],
    [g.teamBId, -margin],
  ] as const) {
    const upTo = (x: number) => normalCdf((x - lead) / sd);
    const bands: Record<MarginBand, number> = {
      under10: upTo(near) - upTo(0),
      '10to25': upTo(far) - upTo(near),
      '25plus': 1 - upTo(far),
    };
    for (const band of MARGIN_BANDS) out.push(...extraLine('margin', g.id, `${id}|${band}`, bands[band], null));
  }
  return out;
}

/**
 * Every price for one week. `allGames` is the whole season, and `sim` must be
 * the run with no picks. A market that can't be priced safely is left off.
 */
export function buildBoard(
  week: number,
  allGames: readonly Game[],
  models: Record<string, GameModel>,
  sim: SimulationResult,
  bracket?: BracketContext | null,
): BoardLine[] {
  const lines: BoardLine[] = [];
  const games = allGames.filter((g) => g.week === week);
  const past = scoringHistory(allGames);
  const upcoming = games.filter((g) => g.status === 'upcoming');
  // A game already under way stays on the board at a price that counts the points banked so far.
  // It needs starters still to play on at least one side; weekly props wait for a week where nothing has started.
  const inPlay = games.filter((g) => g.status === 'live' && ((g.doneA ?? 0) < STARTERS || (g.doneB ?? 0) < STARTERS));
  for (const g of [...upcoming, ...inPlay]) {
    const odds = gameLines(models[g.id]);
    const sides = [
      { id: g.teamAId, win: odds.moneyline.a, spread: odds.spread.a },
      { id: g.teamBId, win: odds.moneyline.b, spread: odds.spread.b },
    ];
    // A favourite too short to quote comes down, but the underdog stays up at a capped longshot price.
    // A game only loses its winner market once it is decided and drops off the board.
    const tooShort = (s: { win: number }) => gameImplied(s.win) > MAX_IMPLIED;
    const lopsided = sides.some(tooShort);
    const cover = [odds.spread.coverA, 1 - odds.spread.coverA];
    sides.forEach((s, i) => {
      lines.push(makeLine('spread', g.id, s.id, gameImplied(0.5), s.spread, undefined, cover[i]));
      if (tooShort(s)) return;
      lines.push(makeLine('moneyline', g.id, s.id, gameImplied(s.win), null, lopsided ? LONGEST_LOPSIDED_UNDERDOG : undefined, s.win));
    });
    lines.push(makeLine('total', g.id, 'over', gameImplied(0.5), odds.total.line, undefined, odds.total.over));
    lines.push(makeLine('total', g.id, 'under', gameImplied(0.5), odds.total.line, undefined, 1 - odds.total.over));
    lines.push(...gameExtras(g, models[g.id]));
  }

  // One-week props need the whole week still to play.
  if (upcoming.length && upcoming.length === games.length) {
    const outlook = simulateWeek(week, upcoming, models, past.high);
    const teams = Object.keys(outlook.top);
    for (const market of ['top_scorer', 'low_scorer'] as const) {
      const chances = market === 'top_scorer' ? outlook.top : outlook.low;
      for (const id of teams) {
        lines.push(makeLine(market, null, id, scorerImplied(market, chances[id], teams.length), null, undefined, chances[id]));
      }
    }
    lines.push(...twoWay('best_score', ['over', 'under'], outlook.bestOver, outlook.bestLine));
    lines.push(...ladder('best_score', outlook.bestLadder));
    lines.push(...twoWay('nailbiter', ['yes', 'no'], outlook.nailbiter, null));
    lines.push(...twoWay('week_points', ['over', 'under'], outlook.points.over, outlook.points.line));
    lines.push(...ladder('week_points', outlook.pointsLadder));
    lines.push(...twoWay('lowest_score', ['over', 'under'], outlook.lowest.over, outlook.lowest.line));
    lines.push(...ladder('lowest_score', outlook.lowestLadder));
    lines.push(...twoWay('closest_game', ['over', 'under'], outlook.closest.over, outlook.closest.line));
    lines.push(...twoWay('upsets', ['over', 'under'], outlook.upsets.over, outlook.upsets.line));
    lines.push(...twoWay('biggest_margin', ['over', 'under'], outlook.blowout.over, outlook.blowout.line));
    lines.push(...twoWay('highest_game', ['over', 'under'], outlook.bigGame.over, outlook.bigGame.line));
    lines.push(...twoWay('high_scores', ['over', 'under'], outlook.highs.over, outlook.highs.line));
    lines.push(...twoWay('low_games', ['over', 'under'], outlook.lowGame.over, outlook.lowGame.line));
    lines.push(...twoWay('blowouts', ['over', 'under'], outlook.routs.over, outlook.routs.line));
    if (outlook.semisClose !== null) lines.push(...twoWay('semis_close', ['yes', 'no'], outlook.semisClose, null));
    // So far, the average of the model and how often it has really happened.
    const bigLoss = (outlook.bigLoss + (past.bigLossWeeks + 1) / (past.weeks + 2)) / 2;
    lines.push(...twoWay('loses_150', ['yes', 'no'], bigLoss, null));
    // Rare big scores: take the higher of the model and the record book.
    const perScore = (past.bigScores + 0.5) / (past.count + 1);
    // The highest score among the teams that lose, trusting the model half as much as an even split.
    for (const id of teams) {
      lines.push(makeLine('best_loser', null, id, scorerImplied('best_loser', outlook.loser[id], teams.length), null, undefined, outlook.loser[id]));
    }
    // Head to head is no longer offered: 132 lines a week and no one bet on them. headToHead() stays for
    // bets already placed and for grading.
    lines.push(...yesOnly('two_hundred', Math.max(outlook.bigScore, 1 - (1 - perScore) ** teams.length)));
    if (past.count) {
      lines.push(...yesOnly('week_high', Math.max(outlook.newHigh, recordChance(past.count, teams.length)), past.high));
    }
  }

  if (past.count && SCORES_LEFT[week] && upcoming.length === games.length && games.length) {
    lines.push(...yesOnly('season_high', recordChance(past.count, SCORES_LEFT[week]), past.high));
  }

  // Once every game in the week is under way, only the games stay up: no season-long or special lines.
  if (games.length && upcoming.length === 0) return lines;

  const season = sim.season;
  lines.push(...twoWay('cut_on_points', ['yes', 'no'], season.cutOnPoints, null));
  lines.push(...twoWay('eight_wins_out', ['yes', 'no'], season.eightWinsMisses, null));
  // With four teams left, these three say what the champion and exact-matchup prices already say.
  const fourLeft = games.some((g) => g.slot === 'playoff-s1' || g.slot === 'playoff-final');
  if (!fourLeft) {
    lines.push(...twoWay('top_seed_title', ['yes', 'no'], season.topSeedWinsTitle, null));
    lines.push(...twoWay('low_seed_title', ['yes', 'no'], season.lowSeedWinsTitle, null));
    lines.push(...twoWay('no_bye_final', ['yes', 'no'], season.noByeTeamInFinal, null));
  }

  // Seeding and points are settled once the regular season is over.
  const regularLeft = allGames.some((g) => g.week <= REGULAR_SEASON_WEEKS && g.status !== 'final');
  const titleGameSet = allGames.some((g) => g.slot === 'playoff-final');
  const futures: Array<[Market, (id: string) => number]> = [
    ['champion', (id) => sim.teams[id].places[0]],
    // In the semifinals, reaching the title game is the semifinal moneyline.
    ['final', (id) => (titleGameSet || fourLeft ? 0 : sim.teams[id].places[0] + sim.teams[id].places[1])],
    ['playoffs', (id) => (regularLeft ? sim.teams[id].playoff : 0)],
    ['top_seed', (id) => (regularLeft ? sim.teams[id].seeds[0] : 0)],
    ['bye', (id) => (regularLeft ? sim.teams[id].bye : 0)],
    ['points_leader', (id) => (regularLeft ? season.pointsLeader[id] : 0)],
    ['consolation', (id) => sim.teams[id].consolationWin],
    ['mile', (id) => sim.teams[id].lastPlace],
  ];
  for (const [market, chance] of futures) {
    for (const id of Object.keys(sim.teams)) {
      let p = chance(id);
      // A team still alive for the playoffs keeps a title price even when no simulated season ended that way.
      if (p <= 0 && (market === 'champion' || market === 'final') && regularLeft && sim.teams[id].playoff > 0) p = 1e-4;
      // Nothing else is offered on a result that never happened in the simulation.
      if (p <= 0) continue;
      const implied = futureImplied(p);
      if (implied > (market === 'champion' ? MAX_IMPLIED : MAX_PROP_IMPLIED)) continue;
      // A long shot is quoted at the longest futures price, never left off.
      lines.push(makeLine(market, null, id, implied, null, undefined, p));
    }
  }
  if (regularLeft) lines.push(...seasonLines(sim));
  // The most places moved, up or down, from the regular-season table to the final one.
  if (!titleGameSet) {
    for (const [id, p] of Object.entries(season.biggestMover)) {
      const implied = futureImplied(Math.min(p, 0.999));
      if (p > 0 && implied <= MAX_PROP_IMPLIED) lines.push(makeLine('biggest_mover', null, id, implied, null, undefined, p));
    }
  }
  if (!titleGameSet) {
    for (const final of season.finals.slice(0, MATCHUPS_OFFERED)) {
      const implied = Math.max(futureImplied(final.p), final.p / (1 - TWO_RESULT_EDGE));
      if (final.p >= 0.005 && implied <= MAX_PROP_IMPLIED) {
        lines.push(makeLine('matchup', null, final.teamIds.join('|'), implied, null, undefined, final.p));
      }
    }
  }
  // Who wins the bracket challenge: priced once the picks are locked and until every bracket game is final.
  if (bracket) {
    for (const [id, p] of Object.entries(bracketWinnerChances(bracket, allGames))) {
      const implied = futureImplied(p);
      if (p >= 0.005 && implied <= MAX_PROP_IMPLIED) lines.push(makeLine('bracket_winner', null, id, implied, null, undefined, p));
    }
  }
  return sameResultSamePrice(lines, games);
}

/**
 * Two bets on the same result carry one price. When a season-long pick is decided by a game on this week's
 * board (the champion in the title game, the consolation winner in its final, last place in the 11th-place
 * game), it takes that game's moneyline price: the moneyline for the team's win, or for the other team's win
 * when the pick is last place.
 */
export function sameResultSamePrice(lines: BoardLine[], games: readonly Game[]): BoardLine[] {
  const decided: Array<{ market: Market; slot: string; loses: boolean }> = [
    { market: 'champion', slot: 'playoff-final', loses: false },
    { market: 'consolation', slot: 'consolation-final', loses: false },
    { market: 'mile', slot: 'consolation-fifth', loses: true },
  ];
  const moneyline = new Map(lines.filter((l) => l.market === 'moneyline').map((l) => [`${l.gameId}|${l.pick}`, l]));
  return lines.map((line) => {
    const rule = decided.find((d) => d.market === line.market);
    const game = rule && games.find((g) => g.slot === rule.slot && (g.teamAId === line.pick || g.teamBId === line.pick));
    if (!rule || !game) return line;
    const side = rule.loses ? (game.teamAId === line.pick ? game.teamBId : game.teamAId) : line.pick;
    const same = moneyline.get(`${game.id}|${side}`);
    return same ? { ...line, price: same.price } : line;
  });
}

/** Every ordered pair of teams playing this week: the first outscores the second. A tie is a push. */
export function headToHead(games: readonly Game[], models: Record<string, GameModel>): BoardLine[] {
  const sides = games.flatMap((g) => [
    { id: g.teamAId, ...models[g.id].a },
    { id: g.teamBId, ...models[g.id].b },
  ]);
  const out: BoardLine[] = [];
  for (const x of sides) {
    for (const y of sides) {
      if (x.id === y.id) continue;
      const sd = Math.hypot(x.sigmaRem, y.sigmaRem) || 1e-9;
      const p = normalCdf((x.expectedFinal - y.expectedFinal) / sd);
      out.push(...extraLine('h2h', null, `${x.id}|${y.id}`, p, null));
    }
  }
  return out;
}

/** Odds that a regular-season record or standing lands over a half-point line, a push taken out. */
function overUnder(chances: readonly number[], line: number): number {
  let over = 0;
  let under = 0;
  chances.forEach((c, value) => {
    if (value > line) over += c;
    else if (value < line) under += c;
  });
  return over + under > 0 ? over / (over + under) : 0.5;
}

/** The half point that splits a spread of outcomes closest to even. */
function middleLine(chances: readonly number[]): number {
  let best = 0.5;
  let gap = Infinity;
  for (let k = 0; k < chances.length - 1; k++) {
    const miss = Math.abs(overUnder(chances, k + 0.5) - 0.5);
    if (miss < gap) {
      gap = miss;
      best = k + 0.5;
    }
  }
  return best;
}

/** Standings bets from the season simulation. Left off once the regular season is over. */
function seasonLines(sim: SimulationResult): BoardLine[] {
  const out: BoardLine[] = [];
  for (const [id, team] of Object.entries(sim.teams)) {
    // Wins are kept in half-wins, so a tie is half a win. Seven and a half wins is a push on a 7.5 line.
    const byWins = team.halfWins.filter((_, h) => h % 2 === 0);
    const winLine = middleLine(byWins);
    const overWins = overUnder(byWins, winLine);
    out.push(...twoWay('season_wins', [`${id}|over`, `${id}|under`], overWins, winLine));

    // Place 1 is the top of the standings. Over means a worse place than the line.
    const places = [0, ...team.seeds];
    const rankLine = middleLine(places);
    const worse = overUnder(places, rankLine);
    out.push(...twoWay('season_rank', [`${id}|over`, `${id}|under`], worse, rankLine));

    // Exact spot: only the likeliest few, and only the "yes" side.
    const likely = team.seeds
      .map((p, r) => ({ place: r + 1, p }))
      .filter((x) => x.p >= 0.04)
      .sort((x, y) => y.p - x.p)
      .slice(0, 3);
    for (const { place, p } of likely) {
      const implied = futureImplied(p);
      if (implied <= MAX_PROP_IMPLIED) out.push(makeLine('season_finish', null, `${id}|${place}`, implied, null, undefined, p));
    }
  }
  for (const [id, p] of Object.entries(sim.season.recordLeader)) {
    const implied = futureImplied(Math.min(p, 0.999));
    if (p > 0 && implied <= MAX_PROP_IMPLIED) out.push(makeLine('record_leader', null, id, implied, null, undefined, p));
  }
  return out;
}

const isGameLine = (market: Market | 'parlay'): boolean =>
  market === 'moneyline' || market === 'spread' || market === 'total';

export const isCore = (market: Market): boolean =>
  market === 'moneyline' || market === 'spread' || market === 'total' || market === 'champion';

export const stakeCap = (market: Market, settings: BookSettings): number => {
  if (isGameLine(market)) return settings.maxStake;
  if ((WEEK_MARKETS as readonly string[]).includes(market) || (GAME_EXTRA_MARKETS as readonly string[]).includes(market)) {
    return settings.maxPropStake;
  }
  return settings.maxFutureStake ?? 250;
};

/** The most a boosted bet can be on this line. */
export const boostCap = (line: BoardLine, settings: BookSettings): number =>
  Math.min(stakeCap(line.market, settings), line.boostMax ?? 0);

/** True when this person has already used the week's boost. */
export const usedBoost = (bets: readonly Bet[], week: number): boolean =>
  bets.some((b) => b.boosted === true && b.week === week && b.result !== 'void');

/** How much of the limit is already used by earlier bets. Mirrors book.sql. */
export function alreadyStaked(bets: readonly Bet[], line: BoardLine, week: number): number {
  const weekly = (WEEK_MARKETS as readonly string[]).includes(line.market);
  return bets
    .filter((b) => {
      // A voided bet gives the money and the room back.
      if (b.result === 'void') return false;
      // The limit on a game's extra bets is separate from its spread, total and moneyline.
      if (line.gameId) return b.gameId === line.gameId && isGameLine(b.market) === isGameLine(line.market);
      if (b.market !== line.market) return false;
      if (line.market === 'top_scorer' || line.market === 'low_scorer' || line.market === 'best_loser') {
        return b.week === week && b.pick === line.pick;
      }
      // Either order of the same two teams is one limit.
      if (line.market === 'h2h') {
        return b.week === week && b.pick.split('|').sort().join('|') === line.pick.split('|').sort().join('|');
      }
      // A team's wins, final standing and exact finish each share one limit across both sides.
      if (line.market === 'season_wins' || line.market === 'season_rank' || line.market === 'season_finish') {
        return b.pick.split('|')[0] === line.pick.split('|')[0];
      }
      if (weekly) return b.week === week;
      // A new record makes a new question.
      if (line.market === 'season_high') return b.line === line.line;
      // Both sides of a season question share one limit.
      if ((SPECIAL_MARKETS as readonly string[]).includes(line.market)) return true;
      return b.pick === line.pick;
    })
    .reduce((sum, b) => sum + b.stake, 0);
}

/** Seed number now, from finished regular-season games: record, then points. */
export function currentSeed(games: readonly Game[], teamId: string): number {
  const table = new Map<string, { halves: number; points: number }>();
  for (const g of games) {
    if (g.week > REGULAR_SEASON_WEEKS) continue;
    for (const [id, mine, theirs] of [
      [g.teamAId, g.scoreA, g.scoreB],
      [g.teamBId, g.scoreB, g.scoreA],
    ] as const) {
      const row = table.get(id) ?? { halves: 0, points: 0 };
      if (g.status === 'final') {
        row.halves += mine > theirs ? 2 : mine === theirs ? 1 : 0;
        row.points += mine;
      }
      table.set(id, row);
    }
  }
  const order = [...table].sort(
    ([a, x], [b, y]) => y.halves - x.halves || Math.round(y.points * 100) - Math.round(x.points * 100) || a.localeCompare(b),
  );
  return order.findIndex(([id]) => id === teamId) + 1;
}

const OWN = 'You can’t bet against your own team.';
const OWN_GAME = 'In your own game you can only bet your team to win.';

/** Why this person can't take this line, or null. Mirrors book.sql. */
export function blockedReason(
  line: BoardLine,
  me: string,
  week: number,
  games: readonly Game[],
): string | null {
  const mine = games.find((g) => g.week === week && (g.teamAId === me || g.teamBId === me));
  if (line.gameId) {
    if (line.gameId !== mine?.id) return null;
    // Your lineup moves the spread, the margin and the total, so only your moneyline is open.
    return line.market === 'moneyline' && line.pick === me ? null : OWN_GAME;
  }
  if (
    (line.market === 'mile' || line.market === 'low_scorer' || line.market === 'best_loser' || line.market === 'biggest_mover') &&
    line.pick === me
  ) {
    return OWN;
  }
  if (line.market === 'h2h' && line.pick.split('|')[1] === me) return OWN;
  const [team, side] = line.pick.split('|');
  if (team === me) {
    if (line.market === 'season_wins' && side === 'under') return OWN;
    if (line.market === 'season_rank' && side === 'over') return OWN;
    if (line.market === 'season_finish' && Number(side) > 6) return OWN;
  }
  const seed = currentSeed(games, me);
  const againstSeed =
    (line.market === 'top_seed_title' && line.pick === 'no' && seed === 1) ||
    (line.market === 'low_seed_title' && line.pick === 'no' && (seed === 5 || seed === 6)) ||
    (line.market === 'no_bye_final' && line.pick === 'yes' && (seed === 1 || seed === 2));
  return againstSeed ? OWN : null;
}

/** What's left of this week's parlay limit. Mirrors book.sql. */
export const parlayRoom = (bets: readonly Bet[], week: number, settings: BookSettings): number =>
  Math.max(
    0,
    settings.maxParlayStake -
      bets
        .filter((b) => b.market === 'parlay' && b.week === week && b.result !== 'void' && !b.free)
        .reduce((sum, b) => sum + b.stake, 0),
  );

/** A ready-made parlay: the line keys to put on the slip in one tap, with the words for its card. */
export interface FeaturedParlay {
  id: string;
  title: string;
  /** One line under the title. */
  tagline: string;
  emoji: string;
  /** Which colour the card wears. */
  tone: 'in' | 'bad' | 'bye' | 'accent' | 'plain';
  keys: string[];
}

/**
 * Themed parlays built from the posted game lines, one leg per matchup and never more than the parlay limit.
 * Lines this person can't take (their own game) and lines the book has taken down are left out, and a card
 * with fewer than the minimum legs isn't offered. Pick'em games have no underdog or favourite.
 */
export function featuredParlays(
  lines: readonly BoardLine[],
  blocked: (line: BoardLine) => string | null = () => null,
): FeaturedParlay[] {
  const open = lines.filter((l) => l.gameId !== null && !l.suspended && blocked(l) === null);
  const of = (market: Market, keep: (l: BoardLine) => boolean) => open.filter((l) => l.market === market && keep(l));
  /** At most one line per matchup, the best by `rank`, then the best few across matchups. */
  const pick = (candidates: BoardLine[], rank: (l: BoardLine) => number, max: number = PARLAY.maxLegs): BoardLine[] => {
    const best = new Map<string, BoardLine>();
    for (const line of candidates) {
      const seen = best.get(line.gameId as string);
      if (!seen || rank(line) > rank(seen)) best.set(line.gameId as string, line);
    }
    return [...best.values()].sort((a, b) => rank(b) - rank(a) || a.key.localeCompare(b.key)).slice(0, max);
  };
  const card = (
    id: string,
    title: string,
    tagline: string,
    emoji: string,
    tone: FeaturedParlay['tone'],
    legs: BoardLine[],
  ): FeaturedParlay | null =>
    legs.length >= PARLAY.minLegs ? { id, title, tagline, emoji, tone, keys: legs.map((l) => l.key) } : null;

  // The mixtape takes one of each kind from four different matchups.
  const mixtape = (): BoardLine[] => {
    const used = new Set<string>();
    const out: BoardLine[] = [];
    const take = (candidates: BoardLine[], rank: (l: BoardLine) => number) => {
      const choice = candidates.filter((l) => !used.has(l.gameId as string)).sort((a, b) => rank(b) - rank(a) || a.key.localeCompare(b.key))[0];
      if (choice) {
        used.add(choice.gameId as string);
        out.push(choice);
      }
    };
    take(of('moneyline', (l) => l.price <= -130), (l) => -l.price);
    take(of('moneyline', (l) => l.price > 0), (l) => l.price);
    take(of('total', (l) => l.pick === 'over'), (l) => l.line ?? 0);
    take(of('total', (l) => l.pick === 'under'), (l) => -(l.line ?? 0));
    return out;
  };

  return [
    card('favorites', 'All favorites', 'Chalk all the way', '👑', 'in', pick(of('moneyline', (l) => l.price <= -130), (l) => -l.price)),
    card('dogs', 'Dog pack', 'Underdogs to win outright', '🐶', 'bad', pick(of('moneyline', (l) => l.price > 0), (l) => l.price)),
    card('shootout', 'Shootout', 'Every game goes over', '🎆', 'bye', pick(of('total', (l) => l.pick === 'over'), (l) => l.line ?? 0)),
    card('grind', 'Defensive grind', 'Every game stays under', '🧱', 'accent', pick(of('total', (l) => l.pick === 'under'), (l) => -(l.line ?? 0))),
    card('dogs-cover', 'Plus the points', 'Underdogs that keep it close', '➕', 'plain', pick(of('spread', (l) => (l.line ?? 0) > 0), (l) => l.line ?? 0)),
    card('cover-charge', 'Cover charge', 'Favorites that win by enough', '💸', 'in', pick(of('spread', (l) => (l.line ?? 0) < 0), (l) => -(l.line ?? 0))),
    card(
      'coin-flips',
      'Coin flips',
      'The closest calls on the board',
      '🪙',
      'bye',
      pick(of('moneyline', (l) => Math.abs(l.price) <= 125), (l) => -Math.abs(l.price + (l.price > 0 ? -100 : 100)) + l.price / 10_000, 4),
    ),
    card('mixtape', 'The mixtape', 'A favorite, a dog, an over and an under', '🎧', 'accent', mixtape()),
  ].filter((p): p is FeaturedParlay => p !== null);
}

/** What a winning bet returns, stake included, to the cent. */
export function winReturn(stake: number, price: number): number {
  return Math.round((stake + (price > 0 ? (stake * price) / 100 : (stake * 100) / -price)) * 100) / 100;
}

/** 1st, 2nd, 3rd, 4th... */
export function ordinal(n: number): string {
  const rest = n % 100;
  if (rest >= 11 && rest <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10 > 3 ? 0 : n % 10]}`;
}

/** A bet in plain words: what was taken, and where. */
export function describeBet(
  bet: { market: Market | 'parlay'; gameId: string | null; pick: string; line: number | null; legs?: ParlayLeg[] | null },
  week: number,
  games: readonly Game[],
  name: (teamId: string) => string,
): { title: string; detail: string } {
  if (bet.market === 'parlay') {
    return { title: `${bet.legs?.length ?? 0}-leg parlay`, detail: `Week ${week}` };
  }
  const game = bet.gameId ? games.find((g) => g.id === bet.gameId) : undefined;
  const matchup = game ? `${name(game.teamAId)} vs ${name(game.teamBId)}` : '';
  const side = bet.pick.startsWith('over') ? 'Over' : 'Under';
  const answer = bet.pick === 'yes' ? 'Yes' : 'No';
  const title = MARKET_TITLES[bet.market];
  switch (bet.market) {
    case 'moneyline':
      return { title: `${name(bet.pick)} to win`, detail: `Week ${week} · ${matchup}` };
    case 'spread':
      return { title: `${name(bet.pick)} ${formatLine(bet.line ?? 0)}`, detail: `Week ${week} · ${matchup}` };
    case 'total':
      return { title: `${side} ${bet.line} total points`, detail: `Week ${week} · ${matchup}` };
    case 'best_score':
    case 'week_points':
    case 'lowest_score':
    case 'closest_game':
    case 'upsets':
    case 'biggest_margin':
    case 'highest_game':
    case 'high_scores':
    case 'low_games':
    case 'blowouts':
      return { title: `${side} ${bet.line}`, detail: `Week ${week} · ${title}` };
    case 'team_total': {
      const [team, way] = bet.pick.split('|');
      return {
        title: `${name(team)} ${way === 'over' ? 'over' : 'under'} ${bet.line} points`,
        detail: `Week ${week} · ${matchup} · ${title}`,
      };
    }
    case 'alt_spread':
      return {
        title: `${name(bet.pick.split('|')[0])} ${formatLine(bet.line ?? 0)}`,
        detail: `Week ${week} · ${matchup} · ${title}`,
      };
    case 'alt_total':
      return {
        title: `${bet.pick.startsWith('over') ? 'Over' : 'Under'} ${bet.line} total points`,
        detail: `Week ${week} · ${matchup} · ${title}`,
      };
    case 'margin': {
      const [team, band] = bet.pick.split('|');
      return {
        title: `${name(team)} wins by ${MARGIN_WORDS[band as MarginBand] ?? band}`,
        detail: `Week ${week} · ${matchup}`,
      };
    }
    case 'nailbiter':
    case 'two_hundred':
    case 'loses_150':
    case 'semis_close':
      return { title: `${answer}: ${title}`, detail: `Week ${week}` };
    case 'week_high':
      return { title: `${answer}: ${title}`, detail: `Week ${week} · beat ${bet.line?.toFixed(2)}` };
    case 'season_high':
      return { title: `${answer}: ${title}`, detail: `Beat ${bet.line?.toFixed(2)}` };
    case 'cut_on_points':
    case 'eight_wins_out':
    case 'top_seed_title':
    case 'low_seed_title':
    case 'no_bye_final':
      return { title: `${answer}: ${title}`, detail: 'Season special' };
    case 'matchup':
      return { title: bet.pick.split('|').map(name).join(' vs '), detail: title };
    case 'top_scorer':
    case 'low_scorer':
    case 'best_loser':
      return { title: name(bet.pick), detail: `Week ${week} · ${title}` };
    case 'h2h': {
      const [first, second] = bet.pick.split('|');
      return { title: `${name(first)} outscores ${name(second)}`, detail: `Week ${week} · ${title}` };
    }
    case 'season_wins': {
      const [team, way] = bet.pick.split('|');
      return { title: `${name(team)} ${way === 'over' ? 'over' : 'under'} ${bet.line} wins`, detail: 'Regular season' };
    }
    case 'season_rank': {
      const [team, way] = bet.pick.split('|');
      const spot = Math.ceil(bet.line ?? 0);
      return {
        title: way === 'over' ? `${name(team)} finishes ${ordinal(spot)} or worse` : `${name(team)} finishes ${ordinal(spot - 1)} or better`,
        detail: 'Regular-season standing',
      };
    }
    case 'season_finish': {
      const [team, place] = bet.pick.split('|');
      return { title: `${name(team)} finishes ${ordinal(Number(place))}`, detail: 'Regular-season standing' };
    }
    default:
      return { title: name(bet.pick), detail: title };
  }
}

/** What a re-post would change, in plain words for the commissioner. */
export interface BoardChanges {
  /** How many lines move, drop or arrive. */
  count: number;
  /** Ready to read or paste. Empty when nothing changes. */
  text: string;
}

const NUMBER_MARKETS: readonly Market[] = ['spread', 'total', 'best_score'];
/** Weekly over/unders that also post other numbers. */
export const WEEK_LADDERS = ['best_score', 'week_points', 'lowest_score'] as const;

/** What the model thought of one game when its lines were posted. Kept for the book, never shown to bettors. */
export interface GameModelRow {
  gameId: string;
  /** Expected final score of each side, and the part of it already banked. */
  expA: number;
  expB: number;
  bankedA: number;
  bankedB: number;
  /** Points still to come: the expected amount and its spread. */
  remA: number;
  remB: number;
  sdA: number;
  sdB: number;
  doneA: number | null;
  doneB: number | null;
  margin: number;
  total: number;
  /** Spread of the margin and of the total. */
  sd: number;
}

const round2 = (x: number): number => Math.round(x * 100) / 100;

/** The model side of a week's board: one row for every game still being priced. */
export function boardGames(week: number, allGames: readonly Game[], models: Record<string, GameModel>): GameModelRow[] {
  return allGames
    .filter((g) => g.week === week && g.status !== 'final' && models[g.id])
    .map((g) => {
      const { a, b } = models[g.id];
      return {
        gameId: g.id,
        expA: round2(a.expectedFinal),
        expB: round2(b.expectedFinal),
        bankedA: round2(a.score),
        bankedB: round2(b.score),
        remA: round2(a.muRem),
        remB: round2(b.muRem),
        sdA: round2(a.sigmaRem),
        sdB: round2(b.sigmaRem),
        doneA: g.doneA ?? null,
        doneB: g.doneB ?? null,
        margin: round2(a.expectedFinal - b.expectedFinal),
        total: round2(a.expectedFinal + b.expectedFinal),
        sd: round2(Math.hypot(a.sigmaRem, b.sigmaRem)),
      };
    });
}

/**
 * What goes to the database when lines are posted: the lines bettors see, and
 * apart from them the model's own numbers. The posted price carries the house
 * edge. The model chance and the projections do not, and they stay hidden.
 */
export function postPayload(
  week: number,
  allGames: readonly Game[],
  models: Record<string, GameModel>,
  board: readonly BoardLine[],
): { lines: BoardLine[]; model: { lines: Array<{ key: string; fair: number }>; games: GameModelRow[] } } {
  const lines = board.map((l) => {
    const { fair: _fair, ...rest } = l;
    void _fair;
    return rest as BoardLine;
  });
  const fair = board.flatMap((l) => (l.fair === undefined ? [] : [{ key: l.key, fair: l.fair }]));
  return { lines, model: { lines: fair, games: boardGames(week, allGames, models) } };
}

/**
 * Compares the lines bettors see now with the lines this page would post.
 * A price that betting has moved counts as what bettors see today.
 */
export function boardChanges(
  posted: readonly BoardLine[],
  next: readonly BoardLine[],
  week: number,
  games: readonly Game[],
  name: (teamId: string) => string,
): BoardChanges {
  const before = new Map(posted.map((l) => [l.key, l]));
  const after = new Set(next.map((l) => l.key));
  const sections = new Map<string, string[]>();
  let count = 0;
  const add = (section: string, text: string) => {
    sections.set(section, [...(sections.get(section) ?? []), text]);
    count += 1;
  };
  const num = (value: number | null) => (value === null ? '' : formatLine(value));
  const side = (l: BoardLine) =>
    l.pick.startsWith('over') ? 'Over' : l.pick.startsWith('under') ? 'Under' : name(l.pick);
  const describe = (l: BoardLine) => describeBet(l, week, games, name);
  const sectionOf = (l: BoardLine) => {
    if (l.gameId) {
      const g = games.find((x) => x.id === l.gameId);
      return g ? `Week ${g.week} · ${name(g.teamAId)} vs ${name(g.teamBId)}` : 'Game';
    }
    return (WEEK_MARKETS as readonly string[]).includes(l.market) ? 'Weekly props' : 'Season-long';
  };
  /** A short name for one line, without its price. */
  const label = (l: BoardLine) => {
    if (l.market === 'moneyline') return `${name(l.pick)} to win`;
    if (l.pick === 'yes' || l.pick === 'no') return describe(l).title;
    return `${MARKET_TITLES[l.market]}: ${describe(l).title}`;
  };

  // The other numbers on a weekly over/under (`over|line`) are many, so they are reported as counts.
  const isRung = (l: BoardLine) => (WEEK_LADDERS as readonly string[]).includes(l.market) && l.pick.includes('|');
  // A spread or total is one move for both sides, so each game is reported once.
  const numbered = new Map<string, BoardLine[]>();
  for (const l of next) {
    if (!NUMBER_MARKETS.includes(l.market) || !before.has(l.key) || isRung(l)) continue;
    const id = `${l.market}:${l.gameId ?? ''}`;
    numbered.set(id, [...(numbered.get(id) ?? []), l]);
  }
  for (const group of numbered.values()) {
    const first = group[0];
    const was = before.get(first.key)!;
    const parts: string[] = [];
    if (was.line !== first.line) {
      if (first.market === 'spread') parts.push(`${name(first.pick)} ${num(was.line)} → ${num(first.line)}`);
      else parts.push(`${was.line} → ${first.line}`);
    }
    for (const l of group) {
      const b = before.get(l.key)!;
      if (b.price !== l.price) parts.push(`${side(l)} price ${formatPrice(b.price)} → ${formatPrice(l.price)}`);
    }
    const title = first.market === 'spread' ? 'Spread' : first.market === 'total' ? 'Total' : 'Best score of the week';
    if (parts.length) add(sectionOf(first), `${title}: ${parts.join(', ')}`);
  }

  const fresh: string[] = [];
  // A game's extra bets (team totals, alternate lines, margins) are many; report them as counts.
  const isExtra = (l: BoardLine) => (GAME_EXTRA_MARKETS as readonly string[]).includes(l.market);
  const extraNew = new Map<Market, number>();
  const extraGone = new Map<Market, number>();
  const extraMoved = new Map<string, number>();
  let rungsMoved = 0;
  for (const l of next) {
    const b = before.get(l.key);
    if (isRung(l)) {
      if (!b) extraNew.set(l.market, (extraNew.get(l.market) ?? 0) + 1);
      else if (b.price !== l.price || b.line !== l.line) rungsMoved++;
      continue;
    }
    if (isExtra(l)) {
      if (!b) extraNew.set(l.market, (extraNew.get(l.market) ?? 0) + 1);
      else if (b.price !== l.price || b.line !== l.line) {
        extraMoved.set(l.gameId ?? '', (extraMoved.get(l.gameId ?? '') ?? 0) + 1);
      }
      continue;
    }
    if (!b) {
      fresh.push(`${label(l)} at ${formatPrice(l.price)}`);
    } else if (!NUMBER_MARKETS.includes(l.market) && (b.price !== l.price || b.line !== l.line)) {
      const was = b.line !== l.line ? `${num(b.line)} ${formatPrice(b.price)}` : formatPrice(b.price);
      const now = b.line !== l.line ? `${num(l.line)} ${formatPrice(l.price)}` : formatPrice(l.price);
      add(sectionOf(l), `${label(l)}: ${was} → ${now}`);
    }
  }
  for (const [gameId, n] of extraMoved) {
    const g = games.find((x) => x.id === gameId);
    add(g ? sectionOf({ gameId } as BoardLine) : 'Game', `More bets: ${n} ${n === 1 ? 'price' : 'prices'} changed`);
    count += n - 1;
  }
  if (rungsMoved) {
    add('Weekly props', `More numbers: ${rungsMoved} ${rungsMoved === 1 ? 'price' : 'prices'} changed`);
    count += rungsMoved - 1;
  }
  const dropped: string[] = [];
  for (const l of posted) {
    if (after.has(l.key)) continue;
    if (isRung(l)) extraGone.set(l.market, (extraGone.get(l.market) ?? 0) + 1);
    else if (isExtra(l)) extraGone.set(l.market, (extraGone.get(l.market) ?? 0) + 1);
    else dropped.push(`${label(l)} (was ${formatPrice(l.price)})`);
  }
  const plural = (n: number) => `${n} ${n === 1 ? 'line' : 'lines'}`;
  for (const [m, n] of extraNew) fresh.push(`${MARKET_TITLES[m]}: ${plural(n)}`);
  for (const [m, n] of extraGone) dropped.push(`${MARKET_TITLES[m]}: ${plural(n)}`);
  count += fresh.length + dropped.length;
  for (const n of [...extraNew.values(), ...extraGone.values()]) count += n - 1;

  const out: string[] = [];
  // Games in schedule order, then weekly props, then season-long.
  const rank = (section: string) => {
    if (section === 'Weekly props') return games.length;
    if (section === 'Season-long') return games.length + 1;
    return games.findIndex((g) => section === `Week ${g.week} · ${name(g.teamAId)} vs ${name(g.teamBId)}`);
  };
  const ordered = [...sections].sort((a, b) => rank(a[0]) - rank(b[0]));
  for (const [section, items] of ordered) out.push(section, ...items.map((t) => `  ${t}`), '');
  if (dropped.length) out.push('Coming off the board', ...dropped.map((t) => `  ${t}`), '');
  if (fresh.length) out.push('New on the board', ...fresh.map((t) => `  ${t}`), '');
  return { count, text: count ? `What would move (Week ${week})\n\n${out.join('\n').trim()}` : '' };
}

/** The free parlay on offer this week, or null when it's off or already used. */
export const freeParlayOffer = (
  settings: BookSettings,
  bets: readonly Bet[] | undefined,
  week: number,
): { stake: number; minLegs: number } | null => {
  const f = settings.freeParlay;
  if (!f?.enabled || !f.stake) return null;
  if ((bets ?? []).some((b) => b.free && b.week === week && b.result !== 'void')) return null;
  return { stake: f.stake, minLegs: f.minLegs ?? 3 };
};


/** Why a picked winner could not go on the slip. */
export interface SkippedPick {
  gameId: string;
  /** The team that was picked to win. */
  teamId: string;
  why: string;
}

/**
 * Turns picked winners (game id to side) into the moneyline legs that back them, in game order. A pick the board
 * can't take is left out with the reason, so it can be told to the bettor instead of silently dropped.
 */
export function slipFromPicks(
  lines: readonly BoardLine[],
  games: readonly Game[],
  picks: Readonly<Record<string, 'A' | 'B'>>,
  blocked: (line: BoardLine) => string | null,
): { keys: string[]; skipped: SkippedPick[] } {
  const keys: string[] = [];
  const skipped: SkippedPick[] = [];
  for (const g of games) {
    const side = picks[g.id];
    if (!side) continue;
    const teamId = side === 'A' ? g.teamAId : g.teamBId;
    const line = lines.find((l) => l.market === 'moneyline' && l.gameId === g.id && l.pick === teamId);
    if (!line) {
      skipped.push({ gameId: g.id, teamId, why: 'There’s no price on that game.' });
      continue;
    }
    const why = line.suspended ? (line.why ?? 'That line is down right now.') : blocked(line);
    if (why) skipped.push({ gameId: g.id, teamId, why });
    else keys.push(line.key);
  }
  return { keys, skipped };
}
