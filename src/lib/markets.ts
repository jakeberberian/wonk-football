/**
 * Extra tallies collected during the Monte Carlo run for the weekly and season
 * prop markets.
 */
import { BYE_SPOTS, PLAYOFF_SPOTS } from './rules';
import type { Game } from './types';

/** Margin that counts as a nail-biter. */
export const CLOSE_MARGIN = 5;
const HISTOGRAM_SIZE = 600;

export interface WeekMarket {
  week: number;
  /** Chance each team posts the week's highest score. */
  topScorer: Record<string, number>;
  lowScorer: Record<string, number>;
  /** Half-point line closest to a coin flip for the week's best score, and P(over). */
  topScoreLine: number;
  topScoreOver: number;
  biggestMarginLine: number;
  biggestMarginOver: number;
  /** Chance at least one game is decided by fewer than CLOSE_MARGIN points. */
  closeGame: number;
}

export interface SeasonMarket {
  /** Chance each team finishes the regular season with the most points. */
  pointsLeader: Record<string, number>;
  /** The 6th and 7th seeds finish with the same record. */
  cutOnPoints: number;
  /** A team with 8 or more wins misses the playoffs. */
  eightWinsMisses: number;
  topSeedWinsTitle: number;
  /** The 5 or 6 seed wins the title. */
  lowSeedWinsTitle: number;
  noByeTeamInFinal: number;
  /** Most likely championship matchups. */
  finals: Array<{ teamAId: string; teamBId: string; p: number }>;
}

export interface MarketResult {
  weeks: WeekMarket[];
  season: SeasonMarket;
}

/** The half-point line whose over is closest to 50%. */
function balancedLine(histogram: Int32Array, iterations: number): { line: number; over: number } {
  let above = iterations;
  let best = { line: 0.5, over: 1 };
  for (let whole = 0; whole < histogram.length; whole++) {
    above -= histogram[whole];
    // Bucket w holds values in [w - 0.5, w + 0.5), so "above" is P(value > w + 0.5).
    const over = above / iterations;
    if (Math.abs(over - 0.5) < Math.abs(best.over - 0.5)) best = { line: whole + 0.5, over };
  }
  return best;
}

const bucket = (value: number) => Math.min(HISTOGRAM_SIZE - 1, Math.max(0, Math.round(value)));

export function createMarketTally(
  teamIds: readonly string[],
  schedule: readonly Game[],
  sides: ReadonlyArray<{ a: number; b: number }>,
) {
  const n = teamIds.length;
  const openWeeks = [...new Set(schedule.filter((g) => g.status !== 'final').map((g) => g.week))].sort((x, y) => x - y);
  const weeks = openWeeks.map((week) => ({
    week,
    games: schedule.flatMap((g, k) => (g.week === week ? [k] : [])),
    top: new Float64Array(n),
    low: new Float64Array(n),
    topHistogram: new Int32Array(HISTOGRAM_SIZE),
    marginHistogram: new Int32Array(HISTOGRAM_SIZE),
    close: 0,
  }));

  const pointsLeader = new Float64Array(n);
  const finals = new Float64Array(n * n);
  let cutOnPoints = 0;
  let eightWinsMisses = 0;
  let topSeedWinsTitle = 0;
  let lowSeedWinsTitle = 0;
  let noByeTeamInFinal = 0;

  return {
    season(order: Int32Array, halfWins: Int32Array, points: Float64Array) {
      let leader = 0;
      for (let i = 1; i < n; i++) if (points[i] > points[leader]) leader = i;
      pointsLeader[leader]++;
      if (halfWins[order[PLAYOFF_SPOTS - 1]] === halfWins[order[PLAYOFF_SPOTS]]) cutOnPoints++;
      // The best team left out is the 7th seed.
      if (halfWins[order[PLAYOFF_SPOTS]] >= 16) eightWinsMisses++;
    },
    weeks(totalsA: Float64Array, totalsB: Float64Array) {
      for (const w of weeks) {
        let high = -Infinity;
        let low = Infinity;
        let highTeam = 0;
        let lowTeam = 0;
        let widest = 0;
        let narrowest = Infinity;
        for (let j = 0; j < w.games.length; j++) {
          const k = w.games[j];
          const { a, b } = sides[k];
          const x = totalsA[k];
          const y = totalsB[k];
          if (x > high) {
            high = x;
            highTeam = a;
          }
          if (y > high) {
            high = y;
            highTeam = b;
          }
          if (x < low) {
            low = x;
            lowTeam = a;
          }
          if (y < low) {
            low = y;
            lowTeam = b;
          }
          const margin = Math.abs(x - y);
          if (margin > widest) widest = margin;
          if (margin < narrowest) narrowest = margin;
        }
        w.top[highTeam]++;
        w.low[lowTeam]++;
        w.topHistogram[bucket(high)]++;
        w.marginHistogram[bucket(widest)]++;
        if (narrowest < CLOSE_MARGIN) w.close++;
      }
    },
    title(order: Int32Array, winner: number, runnerUp: number) {
      if (winner === 0) topSeedWinsTitle++;
      if (winner >= 4) lowSeedWinsTitle++;
      if (winner >= BYE_SPOTS && runnerUp >= BYE_SPOTS) noByeTeamInFinal++;
      const x = order[winner];
      const y = order[runnerUp];
      finals[Math.min(x, y) * n + Math.max(x, y)]++;
    },
    result(iterations: number): MarketResult {
      const shares = (counts: Float64Array) =>
        Object.fromEntries(teamIds.map((id, i) => [id, counts[i] / iterations]));
      const matchups: SeasonMarket['finals'] = [];
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          if (finals[i * n + j]) {
            matchups.push({ teamAId: teamIds[i], teamBId: teamIds[j], p: finals[i * n + j] / iterations });
          }
        }
      }
      return {
        weeks: weeks.map((w) => {
          const top = balancedLine(w.topHistogram, iterations);
          const margin = balancedLine(w.marginHistogram, iterations);
          return {
            week: w.week,
            topScorer: shares(w.top),
            lowScorer: shares(w.low),
            topScoreLine: top.line,
            topScoreOver: top.over,
            biggestMarginLine: margin.line,
            biggestMarginOver: margin.over,
            closeGame: w.close / iterations,
          };
        }),
        season: {
          pointsLeader: shares(pointsLeader),
          cutOnPoints: cutOnPoints / iterations,
          eightWinsMisses: eightWinsMisses / iterations,
          topSeedWinsTitle: topSeedWinsTitle / iterations,
          lowSeedWinsTitle: lowSeedWinsTitle / iterations,
          noByeTeamInFinal: noByeTeamInFinal / iterations,
          finals: matchups.sort((x, y) => y.p - x.p).slice(0, 6),
        },
      };
    },
  };
}
