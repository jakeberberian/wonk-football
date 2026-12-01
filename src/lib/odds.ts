/**
 * Turns model probabilities into sportsbook-style prices, shaded in the house's
 * favour.
 *
 * Even game lines are -120 both ways and moneylines carry the same edge. The
 * model only knows each team's scoring so far, so someone who knows about 4
 * points more than it does (an injury, a bye, a lineup change) still beats -120.
 * Props and novelty bets are for fun and harder to price, so their edge is much
 * bigger.
 */
import { normalCdf, type GameModel } from './simulator';

/** Two-way game markets: an even line is -120 / -120, adding up to about 109.1%. */
export const GAME_OVERROUND = 12 / 11;
/** Championship odds can't be tested on one season, so the edge is much bigger. */
export const OUTRIGHT_OVERROUND = 1.75;
/** Every championship price is shaded by at least this much probability (+4,900 at the longest). */
export const OUTRIGHT_MIN_MARGIN = 0.02;

export const LONGEST_PRICE = 10_000;
/** If a side is more likely than this after the edge, the market comes down. */
export const MAX_IMPLIED = 0.97;

/**
 * Implied probability of one side of a two-way market, with half the edge added.
 * A spread or total sits on the half point nearest the model's number, so both
 * sides are priced as even: gameImplied(0.5).
 */
export const gameImplied = (p: number): number => p + (GAME_OVERROUND - 1) / 2;

/** Implied probability of a championship price. */
export const outrightImplied = (p: number): number => Math.max(p * OUTRIGHT_OVERROUND, p + OUTRIGHT_MIN_MARGIN);

/*
 * Props and the other futures are for fun and harder to trust, so they carry a
 * much bigger edge here and a smaller stake limit in the database. The minimum
 * margin keeps the longest of them at about +1,900.
 */
export const PROP_OVERROUND = 1.75;
export const PROP_MIN_MARGIN = 0.05;
export const FUTURE_MAX_MARGIN = 0.2;
export const TWO_WAY_PROP_MARGIN = 0.12;
export const MAX_PROP_IMPLIED = 0.9;
/**
 * How far weekly scorer chances are trusted. The rest is spread evenly. In the
 * back-test the model did a little better than guessing on the highest scorer
 * and no better than guessing on the lowest.
 */
export const SCORER_TRUST = { top_scorer: 0.7, low_scorer: 0.4 } as const;

export function scorerImplied(market: keyof typeof SCORER_TRUST, p: number, field: number): number {
  const trust = SCORER_TRUST[market];
  const q = trust * p + (1 - trust) / field;
  return Math.max(q * PROP_OVERROUND, q + PROP_MIN_MARGIN);
}

/** Season-long "this team will" prices: 75% shading, between 5 and 20 points. */
export const futureImplied = (p: number): number =>
  Math.min(Math.max(p * PROP_OVERROUND, p + PROP_MIN_MARGIN), p + FUTURE_MAX_MARGIN);

/** One side of a two-way prop: an even one is -165 / -165. */
export const twoWayPropImplied = (p: number): number => p + TWO_WAY_PROP_MARGIN;

/** Rounds toward a shorter price, so rounding never gives away the edge. */
function roundPrice(value: number): number {
  const size = Math.abs(value);
  const step = size < 200 ? 5 : size < 500 ? 10 : size < 1000 ? 25 : size < 5000 ? 100 : 500;
  const steps = size / step;
  // Plus prices round down, minus prices round up. The nudge absorbs float error.
  return value > 0 ? Math.floor(steps + 1e-6) * step : -Math.ceil(steps - 1e-6) * step;
}

/** American odds for an implied probability strictly between 0 and 1. */
export function americanOdds(p: number): number {
  if (p <= 0) return LONGEST_PRICE;
  if (p >= 1) return -LONGEST_PRICE;
  const raw = p >= 0.5 ? (-100 * p) / (1 - p) : (100 * (1 - p)) / p;
  const price = Math.min(LONGEST_PRICE, Math.max(-LONGEST_PRICE, roundPrice(raw)));
  // -100 and +100 are the same bet. Books show +100.
  return price === -100 ? 100 : price;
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
