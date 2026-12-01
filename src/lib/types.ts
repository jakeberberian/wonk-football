export interface TeamInfo {
  id: string;
  name: string;
  manager: string;
}

export type GameStatus = 'upcoming' | 'live' | 'final';
export type Side = 'A' | 'B';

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
  /** This side's advantage, in points a week over free replacements. */
  edge?: { players: number; picks: number; total: number };
  players?: TradedPlayer[];
  throughWeek?: number;
}

export interface Trade {
  id: string;
  /** ISO date, e.g. "2026-11-21". */
  date: string;
  status: 'completed' | 'vetoed';
  sides: TradeSide[];
}

export interface LeagueData {
  /** Short note such as "Through Week 12". */
  updatedLabel: string;
  teams: TeamInfo[];
  games: Game[];
  trades: Trade[];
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
