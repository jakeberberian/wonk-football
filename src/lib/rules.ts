/** League format and money. None of this identifies anyone. */

export const TEAM_COUNT = 12;
/** Starting lineup spots: QB, 2 WR, 2 RB, TE, 2 FLEX, K, DEF. */
export const STARTERS = 10;
export const PLAYOFF_SPOTS = 6;
export const BYE_SPOTS = 2;
export const REGULAR_SEASON_WEEKS = 14;
/** Weeks up to this one form the fixed starting record. Later weeks can be picked. */
export const BASELINE_THROUGH_WEEK = 12;
export const PICK_WEEKS = [13, 14] as const;
export const PLAYOFF_WEEKS = [15, 16, 17] as const;

export const ENTRY_FEE = 10;
/** Prize by final place (1 = champion, 7 = consolation bracket winner). */
export const PAYOUTS: Record<number, number> = { 1: 80, 2: 25, 3: 10, 7: 5 };
export const PUNISHMENT = 'Beer / hot dog mile';
