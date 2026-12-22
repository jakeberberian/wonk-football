/**
 * Turns model probabilities into sportsbook-style prices, shaded in the house's
 * favour.
 *
 * The house edge is the share of a fair payout the book keeps. It is smallest
 * near 50/50 and grows toward the long shots, where a small error in the model
 * matters most. Even game lines are -120 both ways. The model works from each
 * team's scoring and roster, so someone who knows about 4 points more than it
 * does (a late injury, a lineup change) still beats -120. Props and futures are
 * for fun and harder to price, so their edge is much bigger. Parlays pay far
 * less than their legs multiplied together.
 */
import { normalCdf, type GameModel } from './simulator';

export interface Curve {
  /** House edge on a 50/50 pick. */
  even: number;
  /** House edge that a pick approaches as its chance falls toward zero. */
  tail: number;
}

export const CURVES = {
  /** Moneylines: the same -120 as other game lines when even. */
  game: { even: 1 / 12, tail: 0.6 },
  /** Yes-or-no, over/under and weekly scorer props. An even one is -125 each way. */
  prop: { even: 0.1, tail: 0.4 },
  /** Season-long picks, including the champion. */
  future: { even: 0.12, tail: 0.45 },
} as const satisfies Record<string, Curve>;

/**
 * A bet on two results at once (the exact title matchup) keeps at least the
 * 2-leg parlay's 20% of the fair payout, so it never beats a parlay of the same
 * two games by much. Long shots keep their own, larger edge.
 */
export const TWO_RESULT_EDGE = 0.2;

/** The longest price offered on anything. It also limits how much one hit can win. */
export const LONGEST_PRICE = 2_500;
/** Futures can go longer: up to 100-1. Parlays still stop at LONGEST_PRICE. */
export const LONGEST_FUTURE_PRICE = 10_000;
/** The shortest price a favourite can be quoted at. */
export const SHORTEST_PRICE = -10_000;
/** If a side of a game is more likely than this after the edge, the winner market comes down. */
export const MAX_IMPLIED = 0.97;
/** The same limit for props and futures. */
export const MAX_PROP_IMPLIED = 0.9;

/**
 * The implied probability to price `p` at. Below 50% the edge climbs from
 * `even` toward `tail` as the pick gets longer. Above 50% the favourite carries
 * the same extra probability as an even pick, so a lopsided two-way market adds
 * up to more than an even one.
 */
export function shade(p: number, curve: Curve): number {
  if (p >= 0.5) return p + 0.5 / (1 - curve.even) - 0.5;
  const edge = curve.even + (curve.tail - curve.even) * (1 - 2 * p) ** 2;
  return p / (1 - edge);
}

/**
 * Implied probability of one side of a game line. A spread or total sits on the
 * half point nearest the model's number, so both sides are priced as even:
 * gameImplied(0.5).
 */
export const gameImplied = (p: number): number => shade(p, CURVES.game);
export const propImplied = (p: number): number => shade(p, CURVES.prop);
export const futureImplied = (p: number): number => shade(p, CURVES.future);

/**
 * How far weekly scorer chances are trusted. The rest is spread evenly. In the
 * back-test the model did a little better than guessing on the highest scorer
 * and no better than guessing on the lowest.
 */
export const SCORER_TRUST = { top_scorer: 0.7, low_scorer: 0.4, best_loser: 0.5 } as const;

export function scorerImplied(market: keyof typeof SCORER_TRUST, p: number, field: number): number {
  const trust = SCORER_TRUST[market];
  return propImplied(trust * p + (1 - trust) / field);
}

/** Rounds toward a shorter price, so rounding never gives away the edge. */
function roundPrice(value: number): number {
  const size = Math.abs(value);
  const step = size < 200 ? 5 : size < 500 ? 10 : size < 1000 ? 25 : size < 5000 ? 100 : 500;
  const steps = size / step;
  // Plus prices round down, minus prices round up. The nudge absorbs float error.
  return value > 0 ? Math.floor(steps + 1e-6) * step : -Math.ceil(steps - 1e-6) * step;
}

/** True when the price for this implied probability would be longer than `longest`. */
export function pricesLongerThan(p: number, longest: number): boolean {
  return p > 0 && p < 0.5 && roundPrice((100 * (1 - p)) / p) > longest;
}

/** American odds for an implied probability strictly between 0 and 1. */
export function americanOdds(p: number, longest = LONGEST_PRICE): number {
  if (p <= 0) return longest;
  if (p >= 1) return SHORTEST_PRICE;
  const raw = p >= 0.5 ? (-100 * p) / (1 - p) : (100 * (1 - p)) / p;
  const price = Math.min(longest, Math.max(SHORTEST_PRICE, roundPrice(raw)));
  // -100 and +100 are the same bet. Books show +100.
  return price === -100 ? 100 : price;
}

/**
 * Parlays: two to five game lines from different matchups. The legs' payouts
 * are multiplied, then the book keeps a margin of that payout: 20% with two legs,
 * 30% with three, 40% with four, 50% with five, and 5 points more each time the
 * payout doubles past 4x, up to 65%. At -120 a leg that is about +165 for two
 * (fair is +300) and +310 for three (fair is +700). Also in book.sql.
 */
export const PARLAY = {
  minLegs: 2,
  maxLegs: 5,
  baseMargin: { 2: 0.2, 3: 0.3, 4: 0.4, 5: 0.5 },
  longShotStep: 0.05,
  maxMargin: 0.65,
  startsAt: 4,
} as const;

/** The share of a parlay's multiplied payout the book keeps. */
export const parlayMargin = (product: number, legs: number): number =>
  Math.min(
    PARLAY.maxMargin,
    PARLAY.baseMargin[Math.min(5, Math.max(2, legs)) as 2 | 3 | 4 | 5] +
      PARLAY.longShotStep * Math.max(0, Math.log(product / PARLAY.startsAt) / Math.log(2)),
  );

/** What $1 returns at a price, stake included. */
export const decimalOdds = (price: number): number => (price > 0 ? 1 + price / 100 : 1 + 100 / -price);

/** Decimal odds as shown to people: what $1 returns, stake included. */
export const formatDecimal = (price: number): string => decimalOdds(price).toFixed(2);

/**
 * The price of a parlay, or null if it isn't allowed: the wrong number of legs,
 * or a combination that would pay no more than its best leg on its own.
 */
export function parlayPrice(prices: readonly number[]): number | null {
  const price = parlayQuote(prices);
  if (price === null) return null;
  return decimalOdds(price) > Math.max(...prices.map(decimalOdds)) + 1e-9 ? price : null;
}

/** What the parlay formula gives before the best-leg check, or null if it pays nothing or has the wrong number of legs. */
export function parlayQuote(prices: readonly number[]): number | null {
  if (prices.length < PARLAY.minLegs || prices.length > PARLAY.maxLegs) return null;
  const product = prices.map(decimalOdds).reduce((p, d) => p * d, 1);
  const paid = product * (1 - parlayMargin(product, prices.length));
  if (paid <= 1) return null;
  const raw = paid >= 2 ? (paid - 1) * 100 : -100 / (paid - 1);
  const rounded = Math.min(LONGEST_PRICE, Math.max(SHORTEST_PRICE, roundPrice(raw)));
  return rounded === -100 ? 100 : rounded;
}

export function formatPrice(price: number): string {
  return price > 0 ? `+${price.toLocaleString('en-US')}` : `−${Math.abs(price).toLocaleString('en-US')}`;
}

/** Price text for an implied probability, house edge already included. */
export const priceText = (implied: number): string => formatPrice(americanOdds(implied));

/** Nearest half point, so a line can never push. */
export function halfPoint(value: number): number {
  return Math.floor(value) + 0.5;
}

export interface GameLines {
  moneyline: { a: number; b: number };
  /** Points added to each side. The favourite's number is negative. */
  spread: { a: number; b: number; coverA: number };
  total: { line: number; over: number };
  /** Expected score of each side. */
  expected: { a: number; b: number };
}

/**
 * The margin A - B and the total A + B are both normal. With independent team
 * scores they share the same standard deviation.
 */
export function gameLines(model: GameModel): GameLines {
  const margin = model.a.expectedFinal - model.b.expectedFinal;
  const total = model.a.expectedFinal + model.b.expectedFinal;
  const sd = Math.hypot(model.a.sigmaRem, model.b.sigmaRem) || 1e-9;
  // A is favoured by about `handicap` points.
  const handicap = halfPoint(margin);
  const totalLine = halfPoint(total);
  return {
    moneyline: { a: model.modelProbA, b: 1 - model.modelProbA },
    spread: { a: -handicap, b: handicap, coverA: normalCdf((margin - handicap) / sd) },
    total: { line: totalLine, over: normalCdf((total - totalLine) / sd) },
    expected: { a: model.a.expectedFinal, b: model.b.expectedFinal },
  };
}

export const formatLine = (value: number): string => (value > 0 ? `+${value}` : `−${Math.abs(value)}`);
