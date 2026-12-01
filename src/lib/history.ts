/** Season look-back built only from final scores. */
import { REGULAR_SEASON_WEEKS } from './rules';
import type { Game, TeamInfo } from './types';

export interface LuckRow {
  teamId: string;
  wins: number;
  losses: number;
  points: number;
  average: number;
  /** Record if every team played every other team every week. */
  allPlayWins: number;
  allPlayLosses: number;
  /** Real wins minus the wins that all-play record would earn. */
  luck: number;
}

export interface Highlight {
  label: string;
  week: number;
  gameId: string;
  /** The team the highlight is about (the winner for margins). */
  teamId: string;
  value: number;
}

const finals = (games: readonly Game[]) => games.filter((g) => g.status === 'final' && g.week <= REGULAR_SEASON_WEEKS);

export function luckTable(teams: readonly TeamInfo[], games: readonly Game[]): LuckRow[] {
  const rows = new Map(
    teams.map((t) => [
      t.id,
      { teamId: t.id, wins: 0, losses: 0, points: 0, games: 0, allPlayWins: 0, allPlayLosses: 0, expected: 0 },
    ]),
  );
  const weeks = new Map<number, Array<{ teamId: string; score: number; won: number }>>();
  for (const g of finals(games)) {
    const list = weeks.get(g.week) ?? [];
    const a = g.scoreA > g.scoreB ? 1 : g.scoreA < g.scoreB ? 0 : 0.5;
    list.push({ teamId: g.teamAId, score: g.scoreA, won: a }, { teamId: g.teamBId, score: g.scoreB, won: 1 - a });
    weeks.set(g.week, list);
  }
  for (const scores of weeks.values()) {
    for (const entry of scores) {
      const row = rows.get(entry.teamId)!;
      row.games++;
      row.points += entry.score;
      row.wins += entry.won === 1 ? 1 : 0;
      row.losses += entry.won === 0 ? 1 : 0;
      let beaten = 0;
      let lostTo = 0;
      for (const other of scores) {
        if (other.teamId === entry.teamId) continue;
        if (entry.score > other.score) beaten++;
        else if (entry.score < other.score) lostTo++;
      }
      row.allPlayWins += beaten;
      row.allPlayLosses += lostTo;
      row.expected += beaten / Math.max(1, scores.length - 1);
    }
  }
  return [...rows.values()]
    .map((r) => ({
      teamId: r.teamId,
      wins: r.wins,
      losses: r.losses,
      points: r.points,
      average: r.games ? r.points / r.games : 0,
      allPlayWins: r.allPlayWins,
      allPlayLosses: r.allPlayLosses,
      luck: r.wins - r.expected,
    }))
    .sort((x, y) => y.allPlayWins - x.allPlayWins || y.points - x.points);
}

export function highlights(games: readonly Game[]): Highlight[] {
  const played = finals(games);
  if (!played.length) return [];
  const scores = played.flatMap((g) => [
    { g, teamId: g.teamAId, value: g.scoreA },
    { g, teamId: g.teamBId, value: g.scoreB },
  ]);
  const margins = played.map((g) => ({
    g,
    teamId: g.scoreA >= g.scoreB ? g.teamAId : g.teamBId,
    value: Math.abs(g.scoreA - g.scoreB),
  }));
  const pick = <T extends { g: Game; teamId: string; value: number }>(label: string, list: T[], better: 1 | -1) => {
    const best = list.reduce((x, y) => ((y.value - x.value) * better > 0 ? y : x));
    return { label, week: best.g.week, gameId: best.g.id, teamId: best.teamId, value: best.value };
  };
  return [
    pick('Highest score', scores, 1),
    pick('Lowest score', scores, -1),
    pick('Biggest blowout', margins, 1),
    pick('Closest win', margins, -1),
  ];
}
