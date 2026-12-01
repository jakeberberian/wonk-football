import { BASELINE_THROUGH_WEEK, REGULAR_SEASON_WEEKS } from './rules';
import type { BaselineTeam, Game, LeagueData } from './types';

export interface Season {
  /** Records through the baseline week. */
  baseline: BaselineTeam[];
  /** Regular-season games that come after the baseline, in week order. */
  open: Game[];
  /** Playoff and consolation games entered so far. */
  playoffGames: Game[];
}

const byWeekThenId = (a: Game, b: Game) => a.week - b.week || a.id.localeCompare(b.id, 'en', { numeric: true });

export function buildSeason(data: Pick<LeagueData, 'teams' | 'games'>): Season {
  const baseline = new Map<string, BaselineTeam>(
    data.teams.map((t) => [t.id, { id: t.id, wins: 0, losses: 0, ties: 0, pf: 0, gamesPlayed: 0 }]),
  );
  for (const g of data.games) {
    if (g.week > BASELINE_THROUGH_WEEK || g.status !== 'final') continue;
    const a = baseline.get(g.teamAId);
    const b = baseline.get(g.teamBId);
    if (!a || !b) continue;
    a.pf += g.scoreA;
    b.pf += g.scoreB;
    a.gamesPlayed++;
    b.gamesPlayed++;
    if (g.scoreA > g.scoreB) {
      a.wins++;
      b.losses++;
    } else if (g.scoreB > g.scoreA) {
      b.wins++;
      a.losses++;
    } else {
      a.ties++;
      b.ties++;
    }
  }
  // Fantasy scores have two decimals. Round away floating point dust.
  for (const t of baseline.values()) t.pf = Math.round(t.pf * 100) / 100;
  return {
    baseline: data.teams.map((t) => baseline.get(t.id) as BaselineTeam),
    open: data.games
      .filter((g) => g.week > BASELINE_THROUGH_WEEK && g.week <= REGULAR_SEASON_WEEKS)
      .sort(byWeekThenId),
    playoffGames: data.games.filter((g) => g.week > REGULAR_SEASON_WEEKS && g.slot).sort(byWeekThenId),
  };
}

/** Catches data entry mistakes before they turn into wrong odds. */
export function validateLeague(data: Pick<LeagueData, 'teams' | 'games'>): string[] {
  const problems: string[] = [];
  const ids = new Set(data.teams.map((t) => t.id));
  const seen = new Set<string>();
  for (const g of data.games) {
    if (!ids.has(g.teamAId) || !ids.has(g.teamBId)) problems.push(`Game ${g.id} references an unknown team.`);
    if (g.status === 'final' && g.scoreA === 0 && g.scoreB === 0) problems.push(`Game ${g.id} is final but has no scores.`);
    if (g.status === 'live' && ((g.scoreA !== 0 && !g.doneA) || (g.scoreB !== 0 && !g.doneB))) {
      problems.push(`Game ${g.id} is live with points but no count of starters who have played.`);
    }
    if (g.week > REGULAR_SEASON_WEEKS) continue;
    if (g.week <= BASELINE_THROUGH_WEEK && g.status !== 'final') problems.push(`Game ${g.id} should be final.`);
    for (const id of [g.teamAId, g.teamBId]) {
      const key = `${g.week}:${id}`;
      if (seen.has(key)) problems.push(`A team is scheduled twice in Week ${g.week}.`);
      seen.add(key);
    }
  }
  return problems;
}
