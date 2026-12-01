/** League format, money and scoring. None of this identifies anyone. */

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

export const LEAGUE_SETTINGS: Array<[string, string]> = [
  ['Playoffs', '6 teams, Weeks 15–17 (ends Monday, Jan 4)'],
  ['Byes', 'Seeds 1 and 2 skip Week 15'],
  ['Consolation bracket', 'Seeds 7–12, same shape as the playoffs'],
  ['Standings tiebreaker', 'Total Points For'],
  ['Playoff tie-breaker (Yahoo setting)', 'Best regular season record vs opponent wins'],
  ['Reseeding', 'No'],
  ['Divisions', 'No'],
  ['Roster', 'QB, 2 WR, 2 RB, TE, 2 FLEX, K, DEF, 5 bench, 1 IR'],
  ['Scoring', 'Fractional and negative points allowed'],
  ['Lock eliminated teams', 'Yes'],
];

export const SCORING: Array<{ group: string; items: Array<[string, string]> }> = [
  {
    group: 'Offense',
    items: [
      ['Passing yards', '1 per 25'],
      ['Passing TD', '4'],
      ['Interception thrown', '−1'],
      ['Rushing yards', '1 per 10'],
      ['Rushing TD', '6'],
      ['Reception', '1'],
      ['Receiving yards', '1 per 10'],
      ['Receiving TD', '6'],
      ['Return TD', '6'],
      ['2-point conversion', '2'],
      ['Fumble lost', '−2'],
      ['Offensive fumble return TD', '6'],
    ],
  },
  {
    group: 'Kicker',
    items: [
      ['Field goal 0–39 yards', '3'],
      ['Field goal 40–49 yards', '4'],
      ['Field goal 50+ yards', '5'],
      ['Extra point', '1'],
    ],
  },
  {
    group: 'Defense / special teams',
    items: [
      ['Sack', '1'],
      ['Interception', '2'],
      ['Fumble recovery', '2'],
      ['Touchdown', '6'],
      ['Safety', '2'],
      ['Blocked kick', '2'],
      ['Kick or punt return TD', '6'],
      ['Extra point returned', '2'],
      ['Points allowed: 0', '10'],
      ['Points allowed: 1–6', '7'],
      ['Points allowed: 7–13', '4'],
      ['Points allowed: 14–20', '1'],
      ['Points allowed: 21–27', '0'],
      ['Points allowed: 28–34', '−1'],
      ['Points allowed: 35+', '−4'],
    ],
  },
];
