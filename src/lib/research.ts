/** Season analytics built only from final regular-season scores. */
import { REGULAR_SEASON_WEEKS } from './rules';
import type { Game, TeamInfo } from './types';

export interface ResearchRow {
  teamId: string;
  games: number;
  wins: number;
  losses: number;
  pointsFor: number;
  pointsAgainst: number;
  average: number;
  /** Average of the last four weeks, or fewer if fewer have been played. */
  recent: number;
  /** Average points the opponents scored in their other games. */
  opponentAverage: number;
  /** Spread of weekly scores. A low number means a steady team. */
  spread: number;
  high: number;
  low: number;
  /** Win share from points scored and allowed, and the wins that earns over the games played. */
  pythagoreanWins: number;
  pythagoreanLosses: number;
  /** Real wins minus Pythagorean wins. */
  gap: number;
  /** Record if each week's win went to every team above the league's median score. */
  medianWins: number;
  medianLosses: number;
  /** Games decided by fewer than CLOSE points. */
  closeWins: number;
  closeLosses: number;
  /** Season average and last-four average, blended, as a z-score. */
  power: number;
}

export interface Research {
  rows: ResearchRow[];
  /** The exponent used for Pythagorean wins, fitted to this league's scoring. */
  exponent: number;
  weeks: number;
}

export const CLOSE = 10;
const RECENT_WEEKS = 4;

const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const spreadOf = (xs: readonly number[]) => {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
};
const median = (xs: readonly number[]) => {
  const sorted = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

export function researchTable(teams: readonly TeamInfo[], games: readonly Game[]): Research {
  const played = games.filter((g) => g.status === 'final' && g.week <= REGULAR_SEASON_WEEKS);
  const weeks = [...new Set(played.map((g) => g.week))].sort((a, b) => a - b);
  const all = played.flatMap((g) => [g.scoreA, g.scoreB]);
  const margins = played.map((g) => g.scoreA - g.scoreB);
  // Win chance is a bell curve in the margin; Pythagorean wins are a logistic curve in log(for / against).
  // Matching their slopes at an even matchup gives the exponent: about 1.7 times the typical score over the margin spread.
  const exponent = played.length >= 6 && spreadOf(margins) > 0 ? Math.min(20, Math.max(3, (1.702 * mean(all)) / spreadOf(margins))) : 8;

  type Entry = { week: number; score: number; against: number; opponent: string };
  const log = new Map<string, Entry[]>(teams.map((t) => [t.id, []]));
  for (const g of played) {
    log.get(g.teamAId)?.push({ week: g.week, score: g.scoreA, against: g.scoreB, opponent: g.teamBId });
    log.get(g.teamBId)?.push({ week: g.week, score: g.scoreB, against: g.scoreA, opponent: g.teamAId });
  }
  const medians = new Map<number, number>(
    weeks.map((w) => [w, median(played.filter((g) => g.week === w).flatMap((g) => [g.scoreA, g.scoreB]))]),
  );
  const average = new Map([...log].map(([id, entries]) => [id, mean(entries.map((e) => e.score))]));

  const rows = teams.map((t): ResearchRow => {
    const entries = (log.get(t.id) ?? []).sort((a, b) => a.week - b.week);
    const scores = entries.map((e) => e.score);
    const pf = scores.reduce((a, b) => a + b, 0);
    const pa = entries.reduce((a, e) => a + e.against, 0);
    const share = pf + pa > 0 ? pf ** exponent / (pf ** exponent + pa ** exponent) : 0.5;
    const wins = entries.filter((e) => e.score > e.against).length + entries.filter((e) => e.score === e.against).length / 2;
    const med = entries.map((e) => e.score - (medians.get(e.week) ?? e.score));
    const close = entries.filter((e) => Math.abs(e.score - e.against) < CLOSE);
    const opps = entries.map((e) => {
      const other = log.get(e.opponent) ?? [];
      const rest = other.filter((o) => o.opponent !== t.id || o.week !== e.week);
      return mean(rest.map((o) => o.score));
    });
    return {
      teamId: t.id,
      games: entries.length,
      wins,
      losses: entries.length - wins,
      pointsFor: pf,
      pointsAgainst: pa,
      average: mean(scores),
      recent: mean(scores.slice(-RECENT_WEEKS)),
      opponentAverage: mean(opps),
      spread: spreadOf(scores),
      high: scores.length ? Math.max(...scores) : 0,
      low: scores.length ? Math.min(...scores) : 0,
      pythagoreanWins: share * entries.length,
      pythagoreanLosses: (1 - share) * entries.length,
      gap: wins - share * entries.length,
      medianWins: med.filter((d) => d > 0).length + med.filter((d) => d === 0).length / 2,
      medianLosses: med.filter((d) => d < 0).length + med.filter((d) => d === 0).length / 2,
      closeWins: close.filter((e) => e.score > e.against).length,
      closeLosses: close.filter((e) => e.score < e.against).length,
      power: 0,
    };
  });

  const z = (pick: (r: ResearchRow) => number) => {
    const values = rows.map(pick);
    const m = mean(values);
    const sd = spreadOf(values) || 1;
    return (r: ResearchRow) => (pick(r) - m) / sd;
  };
  const season = z((r) => r.average);
  const recent = z((r) => r.recent);
  for (const r of rows) r.power = 0.6 * season(r) + 0.4 * recent(r);
  rows.sort((a, b) => b.power - a.power || b.average - a.average);
  return { rows, exponent: Math.round(exponent * 10) / 10, weeks: weeks.length };
}
