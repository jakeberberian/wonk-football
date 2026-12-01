/**
 * Exact odds for one seeded bracket. There are seven games, so all 128 result
 * paths are enumerated. No sampling noise.
 */
import {
  officialSlotProb,
  SLOTS,
  SLOT_WEEK,
  type BracketId,
  type OfficialSlots,
  type Slot,
  type SlotId,
} from './bracketShape';
import { analyzeGame, playoffWinProb, type ModelSettings, type TeamStrength } from './simulator';
import type { Game } from './types';

export type BracketPicks = Partial<Record<SlotId, string>>;

/** Turns entered playoff games into forced or live win probabilities. */
export function buildOfficialSlots(
  playoffGames: readonly Game[],
  strengths: Record<string, TeamStrength>,
  settings: ModelSettings,
): OfficialSlots {
  const out: OfficialSlots = {};
  for (const g of playoffGames) {
    if (!g.slot || !strengths[g.teamAId] || !strengths[g.teamBId]) continue;
    let probA: number;
    if (g.status === 'final') probA = g.scoreA > g.scoreB ? 1 : g.scoreB > g.scoreA ? 0 : 0.5;
    else probA = analyzeGame(g, strengths[g.teamAId], strengths[g.teamBId], settings).probA;
    out[g.slot as SlotId] = {
      teamAId: g.teamAId,
      teamBId: g.teamBId,
      probA,
      isFinal: g.status === 'final',
      scoreA: g.scoreA,
      scoreB: g.scoreB,
    };
  }
  return out;
}

export interface Contender {
  teamId: string;
  /** League seed, 1-12. */
  seed: number;
  /** Chance this team occupies this side of the game. */
  reach: number;
  /** Chance it wins the game, given that it gets there. */
  winIfThere: number;
}

export interface BracketGame {
  slot: Slot;
  /** Each side lists who could be there, most likely first. */
  sides: [Contender[], Contender[]];
  /** The winner, if picked or official. */
  winner?: string;
  /** Real scores once the game has started. */
  official?: { scores: Record<string, number>; isFinal: boolean };
}

export interface BracketTeamOdds {
  teamId: string;
  seed: number;
  /** Chance of each finish within the bracket. Index 0 wins it. */
  finish: number[];
}

export interface BracketResult {
  games: Record<Slot, BracketGame>;
  teams: BracketTeamOdds[];
  /** Picks still in force. A pick is dropped once its matchup is no longer set. */
  picks: BracketPicks;
}

interface Path {
  p: number;
  slots: Partial<Record<Slot, { top: number; bottom: number; winner: number }>>;
}

const winnerOf = (path: Path, slot: Slot) => path.slots[slot]!.winner;
const loserOf = (path: Path, slot: Slot) => {
  const g = path.slots[slot]!;
  return g.top + g.bottom - g.winner;
};

const PAIRING: Record<Slot, (path: Path) => [number, number]> = {
  q1: () => [3, 4],
  q2: () => [2, 5],
  s1: (path) => [0, winnerOf(path, 'q1')],
  s2: (path) => [1, winnerOf(path, 'q2')],
  fifth: (path) => [loserOf(path, 'q1'), loserOf(path, 'q2')],
  final: (path) => [winnerOf(path, 's1'), winnerOf(path, 's2')],
  third: (path) => [loserOf(path, 's1'), loserOf(path, 's2')],
};

/** `seeds` holds this bracket's six team ids, best seed first. */
export function computeBracket(
  bracket: BracketId,
  seeds: readonly string[],
  strengths: Record<string, TeamStrength>,
  settings: ModelSettings,
  official: OfficialSlots,
  requested: BracketPicks,
): BracketResult {
  const seedOffset = bracket === 'playoff' ? 0 : 6;
  const applied: BracketPicks = {};
  const decided: Partial<Record<Slot, string>> = {};
  const officialInfo: Partial<Record<Slot, BracketGame['official']>> = {};
  let paths: Path[] = [{ p: 1, slots: {} }];

  for (const slot of SLOTS) {
    const id: SlotId = `${bracket}-${slot}`;
    const pairs = paths.map((path) => PAIRING[slot](path));
    // A pick only counts when both teams in the game are already settled.
    const settled = pairs.every(([t, b]) => t === pairs[0][0] && b === pairs[0][1]);
    const [first, second] = pairs[0];
    const real = official[id];
    const realMatches =
      settled && real !== undefined && officialSlotProb(official, bracket, slot, seeds[first], seeds[second]) !== undefined;
    if (realMatches) {
      officialInfo[slot] = {
        scores: { [real.teamAId]: real.scoreA, [real.teamBId]: real.scoreB },
        isFinal: real.isFinal,
      };
    }

    let forced = -1;
    if (realMatches && real.isFinal && real.probA !== 0.5) {
      forced = seeds.indexOf(real.probA === 1 ? real.teamAId : real.teamBId);
    } else if (settled && requested[id] !== undefined) {
      const wanted = seeds.indexOf(requested[id] as string);
      if (wanted === first || wanted === second) {
        forced = wanted;
        applied[id] = seeds[wanted];
      }
    }
    if (forced >= 0) decided[slot] = seeds[forced];

    const next: Path[] = [];
    paths.forEach((path, i) => {
      const [top, bottom] = pairs[i];
      const pTop =
        forced >= 0
          ? forced === top
            ? 1
            : 0
          : (officialSlotProb(official, bracket, slot, seeds[top], seeds[bottom]) ??
            playoffWinProb(strengths[seeds[top]], strengths[seeds[bottom]], settings.sigmaBase, SLOT_WEEK[slot]));
      for (const [winner, p] of [
        [top, pTop],
        [bottom, 1 - pTop],
      ] as const) {
        if (p > 0) next.push({ p: path.p * p, slots: { ...path.slots, [slot]: { top, bottom, winner } } });
      }
    });
    paths = next;
  }

  const games = {} as Record<Slot, BracketGame>;
  for (const slot of SLOTS) {
    const side = (which: 'top' | 'bottom'): Contender[] => {
      const totals = new Map<number, { reach: number; win: number }>();
      for (const path of paths) {
        const g = path.slots[slot]!;
        const entry = totals.get(g[which]) ?? { reach: 0, win: 0 };
        entry.reach += path.p;
        if (g.winner === g[which]) entry.win += path.p;
        totals.set(g[which], entry);
      }
      return [...totals]
        .map(([pos, e]) => ({
          teamId: seeds[pos],
          seed: pos + 1 + seedOffset,
          reach: e.reach,
          winIfThere: e.win / e.reach,
        }))
        .sort((x, y) => y.reach - x.reach || x.seed - y.seed);
    };
    games[slot] = { slot, sides: [side('top'), side('bottom')], winner: decided[slot], official: officialInfo[slot] };
  }

  const finishes = seeds.map(() => [0, 0, 0, 0, 0, 0]);
  const decidingGames: Array<[Slot, number]> = [
    ['final', 0],
    ['third', 2],
    ['fifth', 4],
  ];
  for (const path of paths) {
    for (const [slot, base] of decidingGames) {
      finishes[winnerOf(path, slot)][base] += path.p;
      finishes[loserOf(path, slot)][base + 1] += path.p;
    }
  }
  const teams = seeds.map((teamId, pos) => ({ teamId, seed: pos + 1 + seedOffset, finish: finishes[pos] }));

  return { games, teams, picks: applied };
}
