/** What a bracket matchup looks like on paper, from this season's final regular-season scores. */
import { luckTable } from './history';
import { REGULAR_SEASON_WEEKS } from './rules';
import type { Game, TeamInfo } from './types';

export interface TeamForm {
  teamId: string;
  wins: number;
  losses: number;
  ties: number;
  /** Points scored and allowed a game over the season. */
  scored: number;
  allowed: number;
  /** Points scored a game over the last five weeks played. */
  last5: number | null;
  /** Record if every team had played every other team every week. */
  allPlayWins: number;
  allPlayLosses: number;
}

export interface Meeting {
  week: number;
  /** The first team's score, then the second's. */
  scoreA: number;
  scoreB: number;
}

const finals = (games: readonly Game[]) =>
  games.filter((g) => g.status === 'final' && g.week <= REGULAR_SEASON_WEEKS);

export function teamForms(teams: readonly TeamInfo[], games: readonly Game[]): Record<string, TeamForm> {
  const played = finals(games);
  const luck = new Map(luckTable(teams, games).map((r) => [r.teamId, r]));
  const out: Record<string, TeamForm> = {};
  for (const team of teams) {
    const mine = played
      .filter((g) => g.teamAId === team.id || g.teamBId === team.id)
      .map((g) => {
        const home = g.teamAId === team.id;
        return { week: g.week, pf: home ? g.scoreA : g.scoreB, pa: home ? g.scoreB : g.scoreA };
      })
      .sort((x, y) => x.week - y.week);
    const n = mine.length;
    const last = mine.slice(-5);
    const row = luck.get(team.id);
    out[team.id] = {
      teamId: team.id,
      wins: mine.filter((m) => m.pf > m.pa).length,
      losses: mine.filter((m) => m.pf < m.pa).length,
      ties: mine.filter((m) => m.pf === m.pa).length,
      scored: n ? mine.reduce((s, m) => s + m.pf, 0) / n : 0,
      allowed: n ? mine.reduce((s, m) => s + m.pa, 0) / n : 0,
      last5: last.length ? last.reduce((s, m) => s + m.pf, 0) / last.length : null,
      allPlayWins: row?.allPlayWins ?? 0,
      allPlayLosses: row?.allPlayLosses ?? 0,
    };
  }
  return out;
}

/** Every regular-season game between two teams, from the first team's side. */
export function meetings(a: string, b: string, games: readonly Game[]): Meeting[] {
  return finals(games)
    .filter((g) => (g.teamAId === a && g.teamBId === b) || (g.teamAId === b && g.teamBId === a))
    .map((g) => (g.teamAId === a ? { week: g.week, scoreA: g.scoreA, scoreB: g.scoreB } : { week: g.week, scoreA: g.scoreB, scoreB: g.scoreA }))
    .sort((x, y) => x.week - y.week);
}
