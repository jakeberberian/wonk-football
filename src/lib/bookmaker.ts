/**
 * The bookmaker's view: what the open bets could cost, how likely each outcome
 * is, and how the book has done. Everything here is read-only maths on numbers
 * the commissioner already has. The database enforces the real limits.
 */
import {
  GAME_EXTRA_MARKETS,
  GAME_MARKETS,
  lineKey,
  SPECIAL_MARKETS,
  WEEK_MARKETS,
  type BetFactRow,
  type BoardLine,
  type BookSettings,
  type ExposureParlays,
  type ExposurePick,
  type Market,
} from './book';
import { CURVES, shade, type Curve } from './odds';
import { Rng } from './simulator';

/** Same defaults as the database, used when the commissioner hasn't set one. */
export const RISK_DEFAULTS = {
  maxLiability: 5_000,
  maxPropLiability: 2_500,
  shortenFrom: 0.5,
  maxShorten: 0.1,
  dangerAt: 0.9,
  maxParlayLiability: 10_000,
  velocityStake: 300,
  velocityMinutes: 10,
} as const;

export type RiskLimits = { [K in keyof typeof RISK_DEFAULTS]: number } & { enabled: boolean };

export function riskLimits(settings: BookSettings | undefined): RiskLimits {
  const set = (settings?.risk ?? {}) as Partial<Record<keyof typeof RISK_DEFAULTS, number>> & { enabled?: boolean };
  const pick = (key: keyof typeof RISK_DEFAULTS): number => {
    const value = set[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : RISK_DEFAULTS[key];
  };
  return {
    maxLiability: pick('maxLiability'),
    maxPropLiability: pick('maxPropLiability'),
    shortenFrom: pick('shortenFrom'),
    maxShorten: pick('maxShorten'),
    dangerAt: pick('dangerAt'),
    maxParlayLiability: pick('maxParlayLiability'),
    velocityStake: pick('velocityStake'),
    velocityMinutes: pick('velocityMinutes'),
    enabled: set.enabled !== false,
  };
}

const CORE_MARKETS: readonly Market[] = ['moneyline', 'spread', 'total', 'champion'];
export const isCore = (market: Market): boolean => CORE_MARKETS.includes(market);

/** The money that settles together. Matches book_risk_group in book.sql. */
export function poolKey(market: Market, gameId: string | null, pick: string, line: number | null): string {
  if (market === 'moneyline' || market === 'spread' || market === 'total') return `${market}:${gameId ?? ''}`;
  if (market === 'playoffs' || market === 'bye' || market === 'final') return `${market}:${pick}`;
  if (market === 'season_high') return `${market}:${line ?? ''}`;
  // Each alternate number is its own pool. Over and under on one team's total are one pool, and a game's margins are one.
  if (market === 'alt_spread' || market === 'alt_total') return `${market}:${gameId ?? ''}:${pick}`;
  if (market === 'team_total') return `${market}:${gameId ?? ''}:${pick.split('|')[0]}`;
  if (market === 'margin') return `${market}:${gameId ?? ''}`;
  // A weekly over/under: each number is its own pool, over and under together.
  if (market === 'best_score' || market === 'week_points' || market === 'lowest_score') return `${market}:${line ?? ''}`;
  // Either order of two teams is one pool, and everything on one team's season line is one.
  if (market === 'h2h') return `${market}:${pick.split('|').sort().join('|')}`;
  if (market === 'season_wins' || market === 'season_rank' || market === 'season_finish') {
    return `${market}:${pick.split('|')[0]}`;
  }
  return market;
}

/** Chance of a price, house edge included. */
export const impliedChance = (price: number): number => (price < 0 ? -price / (100 - price) : 100 / (price + 100));

export type BetClass = 'games' | 'props' | 'futures' | 'parlays';
export const BET_CLASSES: readonly BetClass[] = ['games', 'props', 'futures', 'parlays'];
export const CLASS_TITLES: Record<BetClass, string> = {
  games: 'Games',
  props: 'Props',
  futures: 'Futures',
  parlays: 'Parlays',
};

export function betClass(market: Market | 'parlay'): BetClass {
  if (market === 'parlay') return 'parlays';
  if ((GAME_MARKETS as readonly string[]).includes(market) || (GAME_EXTRA_MARKETS as readonly string[]).includes(market)) {
    return 'games';
  }
  if ((WEEK_MARKETS as readonly string[]).includes(market) || (SPECIAL_MARKETS as readonly string[]).includes(market)) {
    return 'props';
  }
  return 'futures';
}

function curveFor(market: Market): Curve {
  const kind = betClass(market);
  return kind === 'games' ? CURVES.game : kind === 'futures' ? CURVES.future : CURVES.prop;
}

/** The chance that would be priced at `price`: the house edge taken back out. */
export function fairChance(price: number, market: Market): number {
  const target = Math.min(impliedChance(price), 0.999);
  const curve = curveFor(market);
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (shade(mid, curve) < target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

// ---------------------------------------------------------------------------
// Liability by pool
// ---------------------------------------------------------------------------

export interface PoolPick {
  pick: string;
  line: number | null;
  market: Market;
  gameId: string | null;
  bets: number;
  stake: number;
  /** Paid out, stake included, if this pick wins. */
  returns: number;
  /** What the book makes if this pick wins and the rest of the pool loses. */
  net: number;
  /** What the book loses (zero or more) if this pick wins. */
  liability: number;
  who: ExposurePick['who'];
}

export interface Pool {
  key: string;
  week: number;
  market: Market;
  gameId: string | null;
  picks: PoolPick[];
  handle: number;
  /** The most the book can lose in this pool, never below zero. */
  liability: number;
  /** The pick that costs the most. */
  worstPick: string;
  cap: number;
  /** Liability as a share of the cap. */
  used: number;
  status: 'ok' | 'shortening' | 'danger';
}

export function buildPools(picks: readonly ExposurePick[], limits: RiskLimits): Pool[] {
  const groups = new Map<string, ExposurePick[]>();
  for (const p of picks) {
    const key = poolKey(p.market, p.gameId, p.pick, p.line);
    const list = groups.get(key);
    if (list) list.push(p);
    else groups.set(key, [p]);
  }
  const pools: Pool[] = [];
  for (const [key, list] of groups) {
    const handle = list.reduce((sum, p) => sum + p.stake, 0);
    const merged = new Map<string, PoolPick>();
    for (const p of list) {
      const id = `${p.pick}|${p.line ?? ''}`;
      const have = merged.get(id);
      if (have) {
        have.bets += p.bets;
        have.stake += p.stake;
        have.returns += p.returns;
        have.who = [...have.who, ...p.who];
      } else {
        merged.set(id, {
          pick: p.pick,
          line: p.line,
          market: p.market,
          gameId: p.gameId,
          bets: p.bets,
          stake: p.stake,
          returns: p.returns,
          net: 0,
          liability: 0,
          who: [...p.who],
        });
      }
    }
    // A pick that wins pays its bets; every other stake in the pool stays with the book.
    const poolPicks = [...merged.values()];
    const picksByPick = new Map<string, number>();
    for (const p of poolPicks) picksByPick.set(p.pick, (picksByPick.get(p.pick) ?? 0) + p.returns);
    for (const p of poolPicks) {
      p.net = Math.round((handle - (picksByPick.get(p.pick) ?? 0)) * 100) / 100;
      p.liability = Math.max(0, -p.net);
    }
    poolPicks.sort((a, b) => b.liability - a.liability || b.stake - a.stake);
    const first = list[0];
    const cap = isCore(first.market) ? limits.maxLiability : limits.maxPropLiability;
    const liability = poolPicks.length ? poolPicks[0].liability : 0;
    const used = cap > 0 ? liability / cap : 0;
    pools.push({
      key,
      week: first.week,
      market: first.market,
      gameId: first.gameId,
      picks: poolPicks,
      handle,
      liability,
      worstPick: poolPicks[0]?.pick ?? '',
      cap,
      used,
      status: used >= limits.dangerAt ? 'danger' : used >= limits.shortenFrom ? 'shortening' : 'ok',
    });
  }
  return pools.sort((a, b) => b.used - a.used || b.handle - a.handle);
}

// ---------------------------------------------------------------------------
// What could happen
// ---------------------------------------------------------------------------

export interface Scenario {
  /** Stakes the book is holding. */
  handle: number;
  /** The average result for the book across every outcome. */
  expected: number;
  /** Every pool going wrong at once. Never likely. */
  ceiling: number;
  p05: number;
  p50: number;
  p95: number;
  worstDraw: number;
  bestDraw: number;
  chanceLoss: number;
  draws: number;
  bins: Array<{ from: number; to: number; count: number }>;
  /** Pools whose outcome is least known, by how much each one moves the result. */
  swings: Array<{ pool: string; sd: number }>;
}

interface SimGroup {
  key: string;
  picks: Array<{ id: string; p: number; returns: number }>;
}

/**
 * Plays the open bets forward. Each pool's outcome is drawn from the chances in
 * the posted prices with the house edge taken out. Pools are treated as
 * independent, which is close for games and loose for season-long markets.
 */
export function simulateBook(
  picks: readonly ExposurePick[],
  parlays: ExposureParlays | null,
  board: readonly BoardLine[],
  limits: RiskLimits,
  options: { draws?: number; seed?: number } = {},
): Scenario {
  const draws = options.draws ?? 6000;
  const byKey = new Map(board.map((l) => [l.key, l]));
  const simKey = poolKey;

  // Chance of every line on the board, grouped by what settles together.
  const groups = new Map<string, Map<string, { p: number; returns: number }>>();
  const touch = (key: string, id: string) => {
    let group = groups.get(key);
    if (!group) groups.set(key, (group = new Map()));
    let entry = group.get(id);
    if (!entry) group.set(id, (entry = { p: 0, returns: 0 }));
    return entry;
  };
  for (const l of board) {
    const entry = touch(simKey(l.market, l.gameId, l.pick, l.line), l.key);
    entry.p = fairChance(l.open ?? l.price, l.market);
  }
  let handle = 0;
  for (const p of picks) {
    const id = lineKey(p.market, p.gameId, p.pick);
    const entry = touch(simKey(p.market, p.gameId, p.pick, p.line), id);
    entry.returns += p.returns;
    handle += p.stake;
    if (!byKey.has(id) && entry.p === 0 && p.who.length) {
      entry.p = fairChance(p.who[p.who.length - 1].price, p.market);
    }
  }
  const chanceOf = (market: Market, gameId: string | null, pick: string, line: number | null, price: number): number => {
    const id = lineKey(market, gameId, pick);
    const entry = groups.get(simKey(market, gameId, pick, line))?.get(id);
    return entry && entry.p > 0 ? entry.p : fairChance(price, market);
  };

  // Parlays are won when every leg is.
  const parlayBets = (parlays?.who ?? []).filter((w) => w.legList && w.legList.length);
  for (const w of parlayBets) handle += w.stake;
  handle += (parlays?.who ?? []).filter((w) => !w.legList || !w.legList.length).reduce((sum, w) => sum + w.stake, 0);

  const sim: SimGroup[] = [];
  for (const [key, group] of groups) {
    const list = [...group.entries()].map(([id, e]) => ({ id, p: e.p, returns: e.returns }));
    const total = list.reduce((sum, e) => sum + e.p, 0);
    if (total > 1) for (const e of list) e.p /= total;
    // Only pools with money on them, or a parlay leg, change the result.
    if (list.some((e) => e.returns > 0) || parlayBets.some((w) => w.legList?.some((leg) => leg.key && list.some((e) => e.id === leg.key)))) {
      sim.push({ key, picks: list });
    }
  }

  // Exact average: each bet pays its return times the chance it wins.
  let expected = handle;
  for (const g of sim) for (const e of g.picks) expected -= e.p * e.returns;
  const parlayReturn = (w: { stake: number; decimal: number }) => w.stake * w.decimal;
  const legChance = (leg: NonNullable<ExposureParlays['who'][number]['legList']>[number]) =>
    chanceOf(leg.market, leg.gameId, leg.pick, leg.line, leg.price);
  let parlayCeiling = 0;
  for (const w of parlayBets) {
    const chance = w.legList!.reduce((product, leg) => product * legChance(leg), 1);
    expected -= chance * parlayReturn(w);
    parlayCeiling += parlayReturn(w) - w.stake;
  }
  for (const w of (parlays?.who ?? []).filter((x) => !x.legList || !x.legList.length)) parlayCeiling += parlayReturn(w) - w.stake;

  const rng = new Rng(options.seed ?? 20_261_201, 'bookmaker');
  const results = new Float64Array(draws);
  const winners = new Map<string, string | null>();
  const moves = new Map<string, number[]>();
  for (let i = 0; i < draws; i++) {
    winners.clear();
    let net = handle;
    for (const g of sim) {
      const u = rng.uniform();
      let acc = 0;
      let won: string | null = null;
      for (const e of g.picks) {
        acc += e.p;
        if (u < acc) {
          won = e.id;
          break;
        }
      }
      winners.set(g.key, won);
      let paid = 0;
      if (won) paid = g.picks.find((e) => e.id === won)?.returns ?? 0;
      net -= paid;
      let list = moves.get(g.key);
      if (!list) moves.set(g.key, (list = []));
      list.push(paid);
    }
    for (const w of parlayBets) {
      const all = w.legList!.every((leg) => {
        const key = simKey(leg.market, leg.gameId, leg.pick, leg.line);
        const won = winners.get(key);
        if (won !== undefined) return won === leg.key;
        return rng.uniform() < legChance(leg);
      });
      if (all) net -= parlayReturn(w);
    }
    results[i] = net;
  }

  const sorted = Float64Array.from(results).sort();
  const at = (q: number) => sorted[Math.min(draws - 1, Math.max(0, Math.floor(q * draws)))];
  const lo = sorted[0];
  const hi = sorted[draws - 1];
  const count = 24;
  const width = hi > lo ? (hi - lo) / count : 1;
  const bins = Array.from({ length: count }, (_, i) => ({ from: lo + i * width, to: lo + (i + 1) * width, count: 0 }));
  for (const value of results) bins[Math.min(count - 1, Math.floor((value - lo) / width))].count++;

  const pools = buildPools(picks, limits);
  const ceiling = -(pools.reduce((sum, p) => sum + p.liability, 0) + parlayCeiling);
  const swings = [...moves.entries()]
    .map(([pool, list]) => {
      const mean = list.reduce((a, b) => a + b, 0) / list.length;
      return { pool, sd: Math.sqrt(list.reduce((a, b) => a + (b - mean) ** 2, 0) / list.length) };
    })
    .sort((a, b) => b.sd - a.sd)
    .slice(0, 5);

  return {
    handle,
    expected,
    ceiling,
    p05: at(0.05),
    p50: at(0.5),
    p95: at(0.95),
    worstDraw: lo,
    bestDraw: hi,
    chanceLoss: results.reduce((n, v) => n + (v < 0 ? 1 : 0), 0) / draws,
    draws,
    bins,
    swings,
  };
}

/** What one bettor's open bets mean for the book. All amounts are the book's result, so a loss is negative. */
export interface PersonBook {
  bets: number;
  /** Their money at risk: what the book keeps if every open bet loses. */
  stake: number;
  /** The most the book pays if every open bet wins, never above zero. */
  worst: number;
  /** The average result for the book, from the posted prices with the margin taken out. */
  expected: number;
}

/** Each bettor's open bets on their own, played forward the same way as the whole book. */
export function personBooks(
  picks: readonly ExposurePick[],
  parlays: ExposureParlays | null,
  board: readonly BoardLine[],
  limits: RiskLimits,
): Record<string, PersonBook> {
  const ids = new Set<string>([
    ...picks.flatMap((p) => p.who.map((w) => w.teamId)),
    ...(parlays?.who ?? []).map((w) => w.teamId),
  ]);
  const out: Record<string, PersonBook> = {};
  for (const id of ids) {
    const mine: ExposurePick[] = picks.flatMap((p) => {
      const who = p.who.filter((w) => w.teamId === id);
      if (!who.length) return [];
      return [{ ...p, who, bets: who.length, stake: who.reduce((n, w) => n + w.stake, 0), returns: who.reduce((n, w) => n + w.stake * w.decimal, 0) }];
    });
    const who = (parlays?.who ?? []).filter((w) => w.teamId === id);
    const own: ExposureParlays = {
      bets: who.length,
      stake: who.reduce((n, w) => n + w.stake, 0),
      returns: who.reduce((n, w) => n + w.stake * w.decimal, 0),
      who,
    };
    const run = simulateBook(mine, own, board, limits, { draws: 1500 });
    out[id] = {
      bets: mine.reduce((n, p) => n + p.bets, 0) + who.length,
      stake: run.handle,
      worst: Math.min(0, run.ceiling),
      expected: run.expected,
    };
  }
  return out;
}

// ---------------------------------------------------------------------------
// How the book has done
// ---------------------------------------------------------------------------

/** Eastern date a bet was placed, as yyyy-mm-dd. */
export const easternDay = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

export interface DayRow {
  day: string;
  games: number;
  props: number;
  futures: number;
  parlays: number;
  total: number;
}

/** Stakes taken each day, by kind of bet. Cancelled bets are left out. */
export function handleByDay(rows: readonly BetFactRow[]): DayRow[] {
  const days = new Map<string, DayRow>();
  for (const r of rows) {
    if (r.voided) continue;
    const day = easternDay(r.placed_at);
    let row = days.get(day);
    if (!row) days.set(day, (row = { day, games: 0, props: 0, futures: 0, parlays: 0, total: 0 }));
    row[betClass(r.market)] += r.free ? 0 : r.stake;
    row.total += r.free ? 0 : r.stake;
  }
  return [...days.values()].sort((a, b) => a.day.localeCompare(b.day));
}

export interface WeekResult {
  week: number;
  /** Money the book kept (negative when it lost). */
  profit: number;
  /** Stakes on bets that are decided. */
  settled: number;
  bets: number;
  byClass: Record<BetClass, number>;
}

/** The book's result by week, over decided bets. A cashed-out bet counts at its sale price. */
export function resultsByWeek(rows: readonly BetFactRow[]): WeekResult[] {
  const weeks = new Map<number, WeekResult>();
  for (const r of rows) {
    if (r.voided || r.net === null || r.result === 'open' || r.result === 'void') continue;
    let w = weeks.get(r.week);
    if (!w) {
      weeks.set(
        r.week,
        (w = { week: r.week, profit: 0, settled: 0, bets: 0, byClass: { games: 0, props: 0, futures: 0, parlays: 0 } }),
      );
    }
    w.profit -= r.net;
    w.settled += r.free ? 0 : r.stake;
    w.bets += 1;
    w.byClass[betClass(r.market)] -= r.net;
  }
  return [...weeks.values()].sort((a, b) => a.week - b.week);
}

/** One line of a breakdown: what came in, what is still open, and what the book kept on decided bets. */
export interface BookRow {
  key: string;
  bets: number;
  handle: number;
  /** Stake still riding on bets not yet decided. */
  open: number;
  /** What the open bets would pay out in profit if every one won. */
  openToWin: number;
  /** Stakes on decided bets. */
  settled: number;
  /** Money the book kept on decided bets (negative when it lost). */
  profit: number;
  /** Profit as a share of settled stakes, or null before anything is decided. */
  hold: number | null;
}

/** Groups bets by whatever the caller picks (market, person, day, week). Cancelled bets are left out. */
export function bookBy(rows: readonly BetFactRow[], keyOf: (r: BetFactRow) => string): BookRow[] {
  const groups = new Map<string, BookRow>();
  for (const r of rows) {
    if (r.voided) continue;
    const key = keyOf(r);
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, bets: 0, handle: 0, open: 0, openToWin: 0, settled: 0, profit: 0, hold: null }));
    const stake = r.free ? 0 : r.stake;
    g.bets += 1;
    g.handle += stake;
    if (r.result === 'open') {
      g.open += stake;
      g.openToWin += r.to_win;
    } else if (r.net !== null && r.result !== 'void') {
      g.settled += stake;
      g.profit -= r.net;
    }
  }
  for (const g of groups.values()) g.hold = g.settled > 0 ? g.profit / g.settled : null;
  return [...groups.values()];
}

/** Per-market summary of what the book has taken and kept. */
export interface MarketRow {
  market: Market | 'parlay';
  bets: number;
  handle: number;
  settled: number;
  profit: number;
}

export function byMarket(rows: readonly BetFactRow[]): MarketRow[] {
  const markets = new Map<string, MarketRow>();
  for (const r of rows) {
    if (r.voided) continue;
    let m = markets.get(r.market);
    if (!m) markets.set(r.market, (m = { market: r.market, bets: 0, handle: 0, settled: 0, profit: 0 }));
    m.bets += 1;
    m.handle += r.free ? 0 : r.stake;
    if (r.net !== null && r.result !== 'open' && r.result !== 'void') {
      m.settled += r.free ? 0 : r.stake;
      m.profit -= r.net;
    }
  }
  return [...markets.values()].sort((a, b) => b.handle - a.handle);
}

/** The parlay legs people lean on, with how many parlays and how much money each is in. */
export interface LegRow {
  key: string;
  market: Market;
  gameId: string;
  pick: string;
  line: number | null;
  parlays: number;
  stake: number;
}

export function parlayLegs(parlays: ExposureParlays | null): LegRow[] {
  const legs = new Map<string, LegRow>();
  for (const w of parlays?.who ?? []) {
    for (const leg of w.legList ?? []) {
      let row = legs.get(leg.key);
      if (!row) {
        legs.set(leg.key, (row = { key: leg.key, market: leg.market, gameId: leg.gameId, pick: leg.pick, line: leg.line, parlays: 0, stake: 0 }));
      }
      row.parlays += 1;
      row.stake += w.stake;
    }
  }
  return [...legs.values()].sort((a, b) => b.stake - a.stake || b.parlays - a.parlays);
}
