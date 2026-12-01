/**
 * Turns model probabilities into sportsbook-style prices. For fun only: nothing
 * here takes bets.
 */
import { normalCdf, type GameModel } from './simulator';

/** A two-way market priced at -110 / -110 adds up to about 104.8%. */
export const GAME_OVERROUND = 1.0476;
/** Extra margin on long lists such as championship odds. */
export const OUTRIGHT_OVERROUND = 1.15;

const MAX_PRICE = 50_000;
const MIN_PRICE = -50_000;

/** Adds the house edge to a fair probability. */
export function withHold(p: number, overround: number): number {
  return Math.min(0.998, p * overround);
}

function roundPrice(value: number): number {
  const size = Math.abs(value);
  const step = size < 200 ? 5 : size < 500 ? 10 : size < 1000 ? 25 : size < 5000 ? 100 : 500;
  return Math.sign(value) * Math.round(size / step) * step;
}

/** American odds for an implied probability strictly between 0 and 1. */
export function americanOdds(p: number): number {
  if (p <= 0) return MAX_PRICE;
  if (p >= 1) return MIN_PRICE;
  const raw = p >= 0.5 ? (-100 * p) / (1 - p) : (100 * (1 - p)) / p;
  const price = Math.min(MAX_PRICE, Math.max(MIN_PRICE, roundPrice(raw)));
  // -100 and +100 are the same bet. Books show +100.
  return price === -100 ? 100 : price;
}

export function formatPrice(price: number): string {
  return price > 0 ? `+${price.toLocaleString('en-US')}` : `−${Math.abs(price).toLocaleString('en-US')}`;
}

/** Price text for a fair probability, optionally with the house edge. */
export function priceText(p: number, hold: boolean, overround = GAME_OVERROUND): string {
  return formatPrice(americanOdds(hold ? withHold(p, overround) : p));
}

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
