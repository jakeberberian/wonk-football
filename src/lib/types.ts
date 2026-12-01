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

export interface Trade {
  id: string;
  /** ISO date, e.g. "2026-11-21". */
  date: string;
  status: 'completed' | 'vetoed';
  sides: Array<{ teamId: string; receives: string[] }>;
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
