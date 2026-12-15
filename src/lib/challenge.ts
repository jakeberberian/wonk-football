/**
 * The bracket challenge: everyone picks the winner of all 14 playoff and consolation games before Week 15.
 * The database keeps the picks and checks that they fit the bracket (supabase/challenge.sql). Everything
 * about scoring is worked out here from the final scores, so the standings never need a separate update.
 */
import { SLOTS, type BracketId, type Slot, type SlotId } from './bracketShape';
import type { Game } from './types';

export const CHALLENGE_BRACKETS: readonly BracketId[] = ['playoff', 'consolation'];

/** Points for calling a game right. Later games are worth more. */
export const SLOT_POINTS: Record<Slot, number> = { q1: 1, q2: 1, s1: 2, s2: 2, fifth: 1, final: 4, third: 2 };
export const BRACKET_POINTS = SLOTS.reduce((sum, slot) => sum + SLOT_POINTS[slot], 0);
export const MAX_POINTS = BRACKET_POINTS * CHALLENGE_BRACKETS.length;

export type ChallengePicks = Partial<Record<SlotId, string>>;

export interface ChallengeEntry {
  teamId: string;
  picks: ChallengePicks;
  tiebreak: number;
}

export interface ChallengeState {
  now: string;
  closesAt: string;
  locked: boolean;
  /** Each bracket's six teams, best seed first. */
  seeds: Record<BracketId, string[] | null>;
  /** Everyone who has entered. Their picks stay hidden until the challenge locks. */
  entered: string[];
  me: { teamId: string; picks: ChallengePicks | null; tiebreak: number | null } | null;
  /** Every entry, once locked. */
  entries: ChallengeEntry[];
}

export const slotId = (bracket: BracketId, slot: Slot): SlotId => `${bracket}-${slot}`;

/** Who is in a game, going by the winners picked so far. Null where a feeder game has no winner yet. */
export function participants(
  bracket: BracketId,
  seeds: readonly string[],
  picks: ChallengePicks,
): Record<Slot, [string | null, string | null]> {
  const pick = (slot: Slot) => picks[slotId(bracket, slot)] ?? null;
  const loser = (slot: Slot, game: [string | null, string | null]) => {
    const winner = pick(slot);
    if (winner === null || game[0] === null || game[1] === null) return null;
    return winner === game[0] ? game[1] : game[0];
  };
  const q1: [string | null, string | null] = [seeds[3], seeds[4]];
  const q2: [string | null, string | null] = [seeds[2], seeds[5]];
  const s1: [string | null, string | null] = [seeds[0], pick('q1')];
  const s2: [string | null, string | null] = [seeds[1], pick('q2')];
  return {
    q1,
    q2,
    s1,
    s2,
    fifth: [loser('q1', q1), loser('q2', q2)],
    final: [pick('s1'), pick('s2')],
    third: [loser('s1', s1), loser('s2', s2)],
  };
}

/** Drops any pick that no longer fits, for example the later rounds after an earlier winner changes. */
export function cleanPicks(bracket: BracketId, seeds: readonly string[], picks: ChallengePicks): ChallengePicks {
  const out: ChallengePicks = { ...picks };
  for (const slot of SLOTS) {
    const id = slotId(bracket, slot);
    const game = participants(bracket, seeds, out)[slot];
    if (out[id] !== undefined && out[id] !== game[0] && out[id] !== game[1]) delete out[id];
  }
  return out;
}

export function isComplete(seeds: Record<BracketId, string[] | null>, picks: ChallengePicks): boolean {
  return CHALLENGE_BRACKETS.every((bracket) => {
    const s = seeds[bracket];
    if (!s) return false;
    const cleaned = cleanPicks(bracket, s, picks);
    return SLOTS.every((slot) => cleaned[slotId(bracket, slot)] !== undefined);
  });
}

/** The winner of every finished bracket game. A tie has no winner. */
export function officialWinners(games: readonly Game[]): ChallengePicks {
  const out: ChallengePicks = {};
  for (const g of games) {
    if (!g.slot || g.status !== 'final' || g.scoreA === g.scoreB) continue;
    out[g.slot as SlotId] = g.scoreA > g.scoreB ? g.teamAId : g.teamBId;
  }
  return out;
}

/** Combined score of the playoff championship game, once it is final. */
export function titleGameTotal(games: readonly Game[]): number | null {
  const g = games.find((x) => x.slot === 'playoff-final' && x.status === 'final');
  return g ? g.scoreA + g.scoreB : null;
}

/** Every way one bracket can still play out, given the games already final. At most 128. */
export function livePaths(
  bracket: BracketId,
  seeds: readonly string[],
  official: ChallengePicks,
): Array<Record<Slot, string>> {
  const paths: Array<Record<Slot, string>> = [];
  const total = 1 << SLOTS.length;
  for (let mask = 0; mask < total; mask++) {
    const picks: ChallengePicks = {};
    const bySlot: Partial<Record<Slot, string>> = {};
    let consistent = true;
    for (let i = 0; i < SLOTS.length; i++) {
      const slot = SLOTS[i];
      const game = participants(bracket, seeds, picks)[slot];
      const winner = (mask >> i) & 1 ? game[1] : game[0];
      const real = official[slotId(bracket, slot)];
      if (winner === null || (real !== undefined && real !== winner)) {
        consistent = false;
        break;
      }
      picks[slotId(bracket, slot)] = winner;
      bySlot[slot] = winner;
    }
    if (consistent) paths.push(bySlot as Record<Slot, string>);
  }
  return paths;
}

export type PickStatus = 'right' | 'wrong' | 'alive' | 'dead';

export interface EntryScore {
  teamId: string;
  points: number;
  /** Most the entry can still finish with. */
  max: number;
  /** How each pick stands. */
  status: Record<SlotId, PickStatus>;
  tiebreak: number;
}

export function scoreEntry(
  entry: ChallengeEntry,
  seeds: Record<BracketId, string[]>,
  official: ChallengePicks,
): EntryScore {
  const status = {} as Record<SlotId, PickStatus>;
  let points = 0;
  let max = 0;
  for (const bracket of CHALLENGE_BRACKETS) {
    const paths = livePaths(bracket, seeds[bracket], official);
    let best = 0;
    for (const path of paths) {
      let sum = 0;
      for (const slot of SLOTS) if (path[slot] === entry.picks[slotId(bracket, slot)]) sum += SLOT_POINTS[slot];
      best = Math.max(best, sum);
    }
    max += best;
    for (const slot of SLOTS) {
      const id = slotId(bracket, slot);
      const pick = entry.picks[id];
      const real = official[id];
      if (real !== undefined) {
        status[id] = real === pick ? 'right' : 'wrong';
        if (real === pick) points += SLOT_POINTS[slot];
      } else {
        status[id] = paths.some((path) => path[slot] === pick) ? 'alive' : 'dead';
      }
    }
  }
  return { teamId: entry.teamId, points, max, status, tiebreak: entry.tiebreak };
}

export interface StandingRow extends EntryScore {
  /** 1-based. Entries still level after the tie-breaker share a place. */
  place: number;
  /** How far the championship-game guess was from the real total, once that game is final. */
  miss: number | null;
}

/** Most points first. Level entries are split by the closest guess at the championship game's total. */
export function standings(scores: readonly EntryScore[], total: number | null): StandingRow[] {
  const rows = scores.map((s) => ({ ...s, miss: total === null ? null : Math.abs(s.tiebreak - total), place: 0 }));
  rows.sort(
    (a, b) =>
      b.points - a.points ||
      (a.miss ?? 0) - (b.miss ?? 0) ||
      b.max - a.max ||
      a.teamId.localeCompare(b.teamId),
  );
  rows.forEach((row, i) => {
    const prev = rows[i - 1];
    row.place = prev && prev.points === row.points && prev.miss === row.miss && (row.miss !== null || prev.max === row.max)
      ? prev.place
      : i + 1;
  });
  return rows;
}
