export interface TeamInfo {
  id: string;
  name: string;
  manager: string;
}

export type GameStatus = 'upcoming' | 'live' | 'final';
export type Side = 'A' | 'B';

/**
 * What is left of one lineup in a game that has started, worked out outside the app from player-level
 * projections, who has already played and who still has a game to go. Numbers only.
 */
export interface LiveSide {
  /** Expected points still to come. */
  rem: number;
  /** Standard deviation of the points still to come. */
  sd: number;
  /** Starters not finished: on the field now, in the Sunday night game, in the Monday night game. */
  left: { live: number; sun: number; mon: number };
}

/** The live picture for one week, kept in the league database next to the scores. */
export interface LiveWeek {
  week: number;
  /** When the scores and lineups were read, e.g. "Sun Dec 13, 5:50 PM ET". */
  asOf: string;
  teams: Record<string, LiveSide>;
}

/** One head-to-head matchup, from any week. */
export interface Game {
  id: string;
  week: number;
  teamAId: string;
  teamBId: string;
  status: GameStatus;
  /** Current score while live, final score once final. */
  scoreA: number;
  scoreB: number;
  /** While live: how many of each side's starters have finished playing. */
  doneA?: number;
  doneB?: number;
  /** While live: what is left of each lineup. Replaces the team-level guess when present. */
  liveA?: LiveSide;
  liveB?: LiveSide;
  /** Playoff weeks only: which bracket game this is, e.g. "playoff-q1". */
  slot?: string;
}

/** A player who changed teams, scored from public box scores with league rules. */
export interface TradedPlayer {
  name: string;
  pos: string;
  /** Points a game this season, or null with no stats yet. */
  ppg: number | null;
  sinceGames: number;
  sincePoints: number;
  /** Short caveat, such as missed games. */
  note?: string;
}

export interface TradeSide {
  teamId: string;
  receives: string[];
  /** The rest is filled in by scripts/grade_trades.py. */
  grade?: string;
  /** This side's advantage, in expected points over free replacements. */
  edge?: { players: number; picks: number; total: number };
  players?: TradedPlayer[];
  throughWeek?: number;
}

/** The written take on a trade, kept in the league database next to the grades. */
export interface TradeTake {
  headline: string;
  /** A few short paragraphs. */
  body: string[];
  /** Grades to show in place of the computed ones, by team id. */
  grades?: Record<string, string>;
  /** Shown under the take, such as a note about how a side was graded. */
  curve?: string;
}

export interface Trade {
  id: string;
  /** ISO date, e.g. "2026-11-21". */
  date: string;
  status: 'completed' | 'vetoed';
  sides: TradeSide[];
  take?: TradeTake;
}

/**
 * What current rosters say about coming weeks, built outside the app by
 * scripts/project_rosters.py. Points only, no player or manager names.
 */
export interface RosterOutlook {
  /** The day the rosters were read, e.g. "2026-12-01". */
  asOf: string;
  /** When the rosters were last edited in the app, as a timestamp. */
  savedAt?: string;
  /** How much of a team's baseline comes from its scores. The rest is its roster. */
  historyWeight: number;
  /**
   * roster: a healthy lineup, in points a week above the average team.
   * weeks: how far each week's lineup is from that team's healthy one
   * (byes, injuries and, where lines are posted, the NFL matchups).
   */
  teams: Record<string, { roster: number; weeks: Record<string, number> }>;
}

export interface LeagueData {
  /** Short note such as "Through Week 12". */
  updatedLabel: string;
  teams: TeamInfo[];
  games: Game[];
  trades: Trade[];
  outlook?: RosterOutlook;
  /** Remaining points in games that are under way. */
  live?: LiveWeek;
  /** True when the app is showing the made-up demo league. */
  isSample: boolean;
}

/** A team's frozen record before the weeks that can still be simulated. */
export interface BaselineTeam {
  id: string;
  wins: number;
  losses: number;
  ties: number;
  pf: number;
  gamesPlayed: number;
}
