/**
 * The chance each Wonk Bracket entry wins the challenge, for the "Wonk Bracket winner" market.
 * It plays the rest of both brackets many times with the same win chances the rest of the book uses,
 * scores every entry the way the challenge does, and counts who finishes first.
 */
import { CHALLENGE_BRACKETS, SLOT_POINTS, officialWinners, participants, slotId, titleGameTotal, type ChallengeEntry, type ChallengePicks } from './challenge';
import { SLOTS, SLOT_WEEK, officialSlotProb, type BracketId, type OfficialSlots } from './bracketShape';
import { DEFAULT_SEED, Rng, meanFor, playoffWinProb, type TeamStrength } from './simulator';
import type { Game } from './types';

export interface BracketContext {
  entries: readonly ChallengeEntry[];
  seeds: Record<BracketId, string[]>;
  strengths: Record<string, TeamStrength>;
  official: OfficialSlots;
  sigma: number;
}

const DRAWS = 20_000;

/** Entries that can still win, with their chance. Empty once every bracket game is final. */
export function bracketWinnerChances(ctx: BracketContext, games: readonly Game[]): Record<string, number> {
  const real = officialWinners(games);
  const slots = CHALLENGE_BRACKETS.length * SLOTS.length;
  if (Object.keys(real).length >= slots || ctx.entries.length === 0) return {};
  const realTotal = titleGameTotal(games);
  const rng = new Rng(DEFAULT_SEED, 'bracket-winner');
  const wins: Record<string, number> = Object.fromEntries(ctx.entries.map((e) => [e.teamId, 0]));
  const points: Record<string, number> = {};
  for (let d = 0; d < DRAWS; d++) {
    for (const e of ctx.entries) points[e.teamId] = 0;
    let finalists: [string | null, string | null] = [null, null];
    for (const bracket of CHALLENGE_BRACKETS) {
      const won: ChallengePicks = {};
      for (const slot of SLOTS) {
        const id = slotId(bracket, slot);
        const [a, b] = participants(bracket, ctx.seeds[bracket], won)[slot];
        if (a === null || b === null) continue;
        let winner = real[id];
        if (winner === undefined) {
          const p =
            officialSlotProb(ctx.official, bracket, slot, a, b) ??
            playoffWinProb(ctx.strengths[a], ctx.strengths[b], ctx.sigma, SLOT_WEEK[slot]);
          winner = rng.uniform() < p ? a : b;
        }
        won[id] = winner;
        if (id === 'playoff-final') finalists = [a, b];
      }
      for (const e of ctx.entries) {
        for (const slot of SLOTS) if (e.picks[slotId(bracket, slot)] === won[slotId(bracket, slot)]) points[e.teamId] += SLOT_POINTS[slot];
      }
    }
    // The tie-breaker: closest guess at the title game's combined score.
    let total = realTotal;
    if (total === null) {
      const [a, b] = finalists;
      const mean = a && b ? meanFor(ctx.strengths[a], 17) + meanFor(ctx.strengths[b], 17) : 240;
      total = mean + Math.SQRT2 * ctx.sigma * rng.normal();
    }
    let top = -1;
    let miss = Infinity;
    let leaders: string[] = [];
    for (const e of ctx.entries) {
      const pts = points[e.teamId];
      const away = Math.abs(e.tiebreak - total);
      if (pts > top || (pts === top && away < miss)) {
        top = pts;
        miss = away;
        leaders = [e.teamId];
      } else if (pts === top && away === miss) leaders.push(e.teamId);
    }
    for (const id of leaders) wins[id] += 1 / leaders.length;
  }
  return Object.fromEntries(Object.entries(wins).map(([id, w]) => [id, w / DRAWS]));
}
