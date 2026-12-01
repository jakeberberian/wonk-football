/**
 * The playoff and consolation brackets share one shape. Positions are local
 * seeds 0..5 (plus an offset of 6 for the consolation bracket).
 *
 *   Week 15   q1: 4 v 5            q2: 3 v 6
 *   Week 16   s1: 1 v winner q1    s2: 2 v winner q2    fifth: loser q1 v loser q2
 *   Week 17   final: winners of s1 and s2               third: losers of s1 and s2
 *
 * In the consolation bracket those are seeds 7-12, so "final" decides 7th place,
 * "third" 9th place and "fifth" 11th place. No reseeding.
 */
export const BRACKET_IDS = ['playoff', 'consolation'] as const;
export type BracketId = (typeof BRACKET_IDS)[number];

/** Listed in an order where every game comes after the games that feed it. */
export const SLOTS = ['q1', 'q2', 's1', 's2', 'fifth', 'final', 'third'] as const;
export type Slot = (typeof SLOTS)[number];
export type SlotId = `${BracketId}-${Slot}`;

export const SLOT_WEEK: Record<Slot, 15 | 16 | 17> = {
  q1: 15,
  q2: 15,
  s1: 16,
  s2: 16,
  fifth: 16,
  final: 17,
  third: 17,
};

/** A playoff game that is already final or under way. */
export interface OfficialSlot {
  teamAId: string;
  teamBId: string;
  /** 1 or 0 once final. */
  probA: number;
  isFinal: boolean;
  scoreA: number;
  scoreB: number;
}

export type OfficialSlots = Partial<Record<SlotId, OfficialSlot>>;

/** P(top wins) from the official game, if this exact pairing is the real one. */
export function officialSlotProb(
  official: OfficialSlots,
  bracket: BracketId,
  slot: Slot,
  topId: string,
  bottomId: string,
): number | undefined {
  const game = official[`${bracket}-${slot}`];
  if (!game) return undefined;
  if (game.teamAId === topId && game.teamBId === bottomId) return game.probA;
  if (game.teamAId === bottomId && game.teamBId === topId) return 1 - game.probA;
  return undefined;
}

/**
 * Plays one bracket. `decide` returns the winning position of a game and
 * `place` receives every team's finishing place (0-based, league wide).
 */
export function playBracket(
  offset: number,
  decide: (slot: Slot, top: number, bottom: number) => number,
  place: (position: number, finish: number) => void,
): void {
  const s0 = offset;
  const s1 = offset + 1;
  const q1 = decide('q1', offset + 3, offset + 4);
  const q1Loser = offset + 3 + (offset + 4) - q1;
  const q2 = decide('q2', offset + 2, offset + 5);
  const q2Loser = offset + 2 + (offset + 5) - q2;
  const semi1 = decide('s1', s0, q1);
  const semi1Loser = s0 + q1 - semi1;
  const semi2 = decide('s2', s1, q2);
  const semi2Loser = s1 + q2 - semi2;
  const fifth = decide('fifth', q1Loser, q2Loser);
  const final = decide('final', semi1, semi2);
  const third = decide('third', semi1Loser, semi2Loser);
  place(final, offset);
  place(semi1 + semi2 - final, offset + 1);
  place(third, offset + 2);
  place(semi1Loser + semi2Loser - third, offset + 3);
  place(fifth, offset + 4);
  place(q1Loser + q2Loser - fifth, offset + 5);
}
