/**
 * What the standings look like with the picked results, and what a team needs to
 * reach the playoffs. Everything here is instant and deterministic. Playoff
 * percentages come separately from the Monte Carlo simulator.
 *
 * Standings order is wins, then Points For. Games that haven't been played have
 * no score, so a scenario uses each team's real points plus expected points for
 * the games left. For a picked game, the expected scores assume that result.
 */
import { BYE_SPOTS, PLAYOFF_SPOTS } from './rules';
import {
  analyzeGame,
  currentStandings,
  DEFAULT_SETTINGS,
  expectedScoresGivenWinner,
  normalCdf,
  type ClinchInfo,
  type GameModel,
  type ModelSettings,
  type Picks,
  type ResolvedGame,
  type TeamStrength,
} from './simulator';
import type { BaselineTeam, Game, Side } from './types';

export type SeedStatus = 'bye' | 'in' | 'out';
/** "now": real standings. "partial": some games picked. "complete": nothing left open. */
export type StandingsMode = 'now' | 'partial' | 'complete';

export interface PointsTiebreak {
  /** Which line is being settled by Points For. */
  line: 'playoff' | 'bye';
  /** The team on the other side of that line with the same record. */
  rivalId: string;
  /** Difference in points, always positive or zero. */
  gap: number;
}

export interface StandingRow {
  teamId: string;
  rank: number;
  wins: number;
  losses: number;
  ties: number;
  points: number;
  /** null while the team's fate is still open. */
  status: SeedStatus | null;
  /** Set when every game is picked and this spot depends on points not yet scored. */
  onPoints: PointsTiebreak | null;
  /** Places gained (positive) or lost compared with the real standings. */
  move: number;
}

export interface Standings {
  mode: StandingsMode;
  rows: StandingRow[];
  pickedCount: number;
  openCount: number;
  /** True when the points column includes games that haven't been played. */
  projectedPoints: boolean;
}

export function modelGames(
  games: readonly ResolvedGame[],
  strengths: Record<string, TeamStrength>,
  settings: ModelSettings,
): Record<string, GameModel> {
  const out: Record<string, GameModel> = {};
  for (const g of games) out[g.id] = analyzeGame(g, strengths[g.teamAId], strengths[g.teamBId], settings);
  return out;
}

const byRecordThenPoints = (
  x: { wins: number; ties: number; points: number; teamId: string },
  y: { wins: number; ties: number; points: number; teamId: string },
) =>
  y.wins + y.ties / 2 - (x.wins + x.ties / 2) || y.points - x.points || x.teamId.localeCompare(y.teamId);

export function computeStandings(
  baseline: readonly BaselineTeam[],
  games: readonly ResolvedGame[],
  models: Record<string, GameModel>,
  clinch: Record<string, ClinchInfo>,
): Standings {
  const open = games.filter((g) => g.status !== 'final');
  const pickedCount = open.filter((g) => g.pick).length;
  const mode: StandingsMode =
    open.length === 0 || pickedCount === open.length ? 'complete' : pickedCount === 0 ? 'now' : 'partial';
  const projectedPoints = pickedCount > 0;

  const real = currentStandings(baseline, games);
  const nowOrder = baseline
    .map((t) => ({ teamId: t.id, wins: real[t.id].wins, ties: real[t.id].ties, points: real[t.id].pf }))
    .sort(byRecordThenPoints);
  const nowRank = new Map(nowOrder.map((r, i) => [r.teamId, i + 1]));

  const table = new Map(nowOrder.map((r) => [r.teamId, { ...r, losses: real[r.teamId].losses }]));
  if (projectedPoints) {
    for (const g of open) {
      const a = table.get(g.teamAId)!;
      const b = table.get(g.teamBId)!;
      const model = models[g.id];
      if (g.pick) {
        const [pointsA, pointsB] = expectedScoresGivenWinner(model, g.pick);
        a.points += pointsA;
        b.points += pointsB;
        const [winner, loser] = g.pick === 'A' ? [a, b] : [b, a];
        winner.wins++;
        loser.losses++;
      } else {
        a.points += model.a.expectedFinal;
        b.points += model.b.expectedFinal;
      }
    }
  }

  const rows: StandingRow[] = [...table.values()].sort(byRecordThenPoints).map((r, i) => {
    const rank = i + 1;
    const c = clinch[r.teamId];
    let status: SeedStatus | null = null;
    if (mode === 'complete') status = rank <= BYE_SPOTS ? 'bye' : rank <= PLAYOFF_SPOTS ? 'in' : 'out';
    else if (c.byeClinched) status = 'bye';
    else if (c.playoffClinched) status = 'in';
    else if (c.eliminated) status = 'out';
    return {
      teamId: r.teamId,
      rank,
      wins: r.wins,
      losses: r.losses,
      ties: r.ties,
      points: r.points,
      status,
      onPoints: null,
      move: projectedPoints ? nowRank.get(r.teamId)! - rank : 0,
    };
  });

  if (mode === 'complete' && open.length > 0) {
    for (const row of rows) {
      const c = clinch[row.teamId];
      let line: PointsTiebreak['line'] | null = null;
      if (!c.playoffClinched && !c.eliminated) line = 'playoff';
      else if (row.rank <= PLAYOFF_SPOTS && !c.byeClinched && !c.byeEliminated) line = 'bye';
      if (!line) continue;
      const cut = line === 'playoff' ? PLAYOFF_SPOTS : BYE_SPOTS;
      const sameRecord = (other: StandingRow) => other.wins === row.wins && other.ties === row.ties;
      // The closest rival across the line.
      const rival =
        row.rank <= cut
          ? rows.find((other) => other.rank > cut && sameRecord(other))
          : [...rows].reverse().find((other) => other.rank <= cut && sameRecord(other));
      if (rival) row.onPoints = { line, rivalId: rival.teamId, gap: Math.abs(row.points - rival.points) };
    }
  }

  return { mode, rows, pickedCount, openCount: open.length, projectedPoints };
}

/* ------------------------------------------------------------------ */
/* Path to the playoffs                                                */
/* ------------------------------------------------------------------ */

export interface PathBucket {
  /** The team's own remaining results in week order, such as "WL". */
  results: string;
  /** Of all the ways the other games can go: how many put the team in on record alone... */
  inCount: number;
  /** ...how many come down to Points For... */
  pointsCount: number;
  /** ...and how many leave it out. */
  outCount: number;
}

export interface PathStep {
  gameId: string;
  side: Side;
  /** One of the team's own games. */
  own: boolean;
  /** The model doesn't expect this result. */
  upset: boolean;
}

export interface PathPlan {
  /** A result for every open game. */
  picks: Picks;
  /** Only the results that matter: flipping any one of them knocks the team out. */
  steps: PathStep[];
  /** Even with these results the spot depends on points. */
  needsPoints: boolean;
}

/** One full set of results for the open games where the team is in or still has a shot. */
export interface PathBracket {
  /** Bit i is set when side B wins open game i. */
  mask: number;
  /** 'in' is in on record alone. 'points' comes down to Points For. */
  verdict: 'in' | 'points';
  /** How likely this exact set of results is. Only used to order the list. */
  chance: number;
  /** The team's final record in this bracket. */
  wins: number;
  losses: number;
  /** For 'points': about how many points it must outscore the closest team it has to pass. 0 if already ahead. */
  gap: number;
}

export interface PathAnalysis {
  /** Open games in the order the bracket masks use. */
  gameIds: string[];
  /** Every way the open games can go. */
  total: number;
  /** Brackets that put the team in on record alone. */
  inCount: number;
  /** Brackets that leave the team in the hunt on Points For. */
  pointsCount: number;
  /** The brackets that count, most likely first. Capped so a long season stays quick. */
  brackets: PathBracket[];
  ownGameIds: string[];
  /** Best own record first. */
  buckets: PathBucket[];
  /** Results present in every way the team can still get in. */
  mustHappen: Array<{ gameId: string; side: Side }>;
  /** The most likely set of results that puts the team in. null if none. */
  plan: PathPlan | null;
}

/** Chance of making up the points gap that counts as close enough to have a shot. */
const CLOSE_ON_POINTS = 0.05;

/** The list on My Path never needs more than this many rows. */
const MAX_LISTED_BRACKETS = 10_000;

export function analyzePaths(
  baseline: readonly BaselineTeam[],
  games: readonly Game[],
  models: Record<string, GameModel>,
  teamId: string,
): PathAnalysis {
  const n = baseline.length;
  const index = new Map(baseline.map((t, i) => [t.id, i]));
  const me = index.get(teamId)!;
  const real = currentStandings(baseline, games);
  const open = games.filter((g) => g.status !== 'final');
  const k = open.length;
  const aIdx = open.map((g) => index.get(g.teamAId)!);
  const bIdx = open.map((g) => index.get(g.teamBId)!);

  const hasOpenGame = new Array<boolean>(n).fill(false);
  open.forEach((_, i) => {
    hasOpenGame[aIdx[i]] = true;
    hasOpenGame[bIdx[i]] = true;
  });

  const baseHalfWins = baseline.map((t) => 2 * real[t.id].wins + real[t.id].ties);
  const basePF = baseline.map((t) => real[t.id].pf);
  // Expected points each side adds, depending on who wins.
  const points = open.map((g) => {
    const model = models[g.id];
    return { A: expectedScoresGivenWinner(model, 'A'), B: expectedScoresGivenWinner(model, 'B') };
  });
  const probA = open.map((g) => models[g.id].modelProbA);

  const ownGames = open.flatMap((_, i) => (aIdx[i] === me || bIdx[i] === me ? [i] : []));
  const buckets = new Map<string, PathBucket>();

  const halfWins = new Array<number>(n);
  const pf = new Array<number>(n);
  const verdicts = new Uint8Array(1 << k); // 0 out, 1 points, 2 in
  const projectedIn = new Uint8Array(1 << k);
  // Rough chance each full set of results gets this team in, once points are considered.
  const entry = new Float64Array(1 << k);
  let alwaysA = (1 << k) - 1;
  let alwaysB = (1 << k) - 1;
  let bestIn = { mask: -1, p: -1 };
  let bestPossible = { mask: -1, p: -1 };
  // How far total points can swing between two teams over the games still to play.
  const ownOpen = open.filter((_, i) => aIdx[i] === me || bIdx[i] === me).length;
  const swing = DEFAULT_SETTINGS.sigmaBase * Math.sqrt(2 * Math.max(1, ownOpen));
  const leads: number[] = [];
  const brackets: PathBracket[] = [];
  let inCount = 0;
  let pointsCount = 0;
  const startWins = real[teamId].wins;
  const startLosses = real[teamId].losses;

  // Bit i of the mask is set when side B wins open game i.
  for (let mask = 0; mask < 1 << k; mask++) {
    for (let t = 0; t < n; t++) {
      halfWins[t] = baseHalfWins[t];
      pf[t] = basePF[t];
    }
    let p = 1;
    for (let i = 0; i < k; i++) {
      const side: Side = (mask >> i) & 1 ? 'B' : 'A';
      halfWins[side === 'A' ? aIdx[i] : bIdx[i]] += 2;
      pf[aIdx[i]] += points[i][side][0];
      pf[bIdx[i]] += points[i][side][1];
      p *= side === 'A' ? probA[i] : 1 - probA[i];
    }

    let surelyAhead = 0;
    let possiblyAhead = 0;
    let projectedAhead = 0;
    leads.length = 0;
    for (let r = 0; r < n; r++) {
      if (r === me) continue;
      if (halfWins[r] > halfWins[me]) {
        surelyAhead++;
        possiblyAhead++;
        projectedAhead++;
      } else if (halfWins[r] === halfWins[me]) {
        if (pf[r] > pf[me]) {
          projectedAhead++;
          leads.push(pf[r] - pf[me]);
        }
        if (!hasOpenGame[r] && !hasOpenGame[me]) {
          if (basePF[r] > basePF[me]) {
            surelyAhead++;
            possiblyAhead++;
          }
        } else {
          possiblyAhead++;
        }
      }
    }
    const verdict = possiblyAhead < PLAYOFF_SPOTS ? 2 : surelyAhead < PLAYOFF_SPOTS ? 1 : 0;
    verdicts[mask] = verdict;
    projectedIn[mask] = verdict > 0 && (verdict === 2 || projectedAhead < PLAYOFF_SPOTS) ? 1 : 0;
    let gapNeeded = 0;
    if (verdict === 2) entry[mask] = 1;
    else if (verdict === 1) {
      // Points to make up: enough tied teams must be passed to get inside the top six.
      const toPass = projectedAhead - (PLAYOFF_SPOTS - 1);
      leads.sort((x, y) => x - y);
      const gap = toPass > 0 ? leads[Math.min(toPass, leads.length) - 1] ?? 0 : 0;
      gapNeeded = gap;
      entry[mask] = toPass > 0 ? normalCdf(-gap / swing) : Math.max(0.5, normalCdf(-gap / swing));
    }

    const results = ownGames.map((i) => ((((mask >> i) & 1) === 0) === (aIdx[i] === me) ? 'W' : 'L')).join('');
    let bucket = buckets.get(results);
    if (!bucket) {
      bucket = { results, inCount: 0, pointsCount: 0, outCount: 0 };
      buckets.set(results, bucket);
    }
    if (verdict === 2) bucket.inCount++;
    else if (verdict === 1) bucket.pointsCount++;
    else bucket.outCount++;

    // A tie on record only counts as a shot when the points gap is within reach.
    const live = verdict === 2 || (verdict === 1 && entry[mask] >= CLOSE_ON_POINTS);
    if (live) {
      if (verdict === 2) inCount++;
      else pointsCount++;
      const won = [...results].filter((r) => r === 'W').length;
      brackets.push({
        mask,
        verdict: verdict === 2 ? 'in' : 'points',
        chance: p * entry[mask],
        wins: startWins + won,
        losses: startLosses + results.length - won,
        gap: gapNeeded,
      });
    }

    if (verdict > 0) {
      alwaysA &= ~mask;
      alwaysB &= mask;
      if (p * entry[mask] > bestPossible.p) bestPossible = { mask, p: p * entry[mask] };
      if (projectedIn[mask] && p > bestIn.p) bestIn = { mask, p };
    }
  }

  const possible = bestPossible.mask >= 0;
  const mustHappen: PathAnalysis['mustHappen'] = [];
  if (possible) {
    open.forEach((g, i) => {
      if ((alwaysA >> i) & 1) mustHappen.push({ gameId: g.id, side: 'A' });
      else if ((alwaysB >> i) & 1) mustHappen.push({ gameId: g.id, side: 'B' });
    });
  }

  let plan: PathPlan | null = null;
  if (possible && k > 0) {
    const useProjected = bestIn.mask >= 0;
    const mask = useProjected ? bestIn.mask : bestPossible.mask;
    // A result is part of the path if flipping it ends it, or at least halves the odds on points.
    const stillIn = (m: number) =>
      useProjected ? projectedIn[m] === 1 : verdicts[m] > 0 && entry[m] >= entry[mask] / 2;
    const picks: Picks = {};
    const steps: PathStep[] = [];
    open.forEach((g, i) => {
      const side: Side = (mask >> i) & 1 ? 'B' : 'A';
      picks[g.id] = side;
      const own = ownGames.includes(i);
      if (own || !stillIn(mask ^ (1 << i))) {
        const sideProb = side === 'A' ? probA[i] : 1 - probA[i];
        steps.push({ gameId: g.id, side, own, upset: sideProb < 0.5 });
      }
    });
    steps.sort((x, y) => Number(y.own) - Number(x.own));
    plan = { picks, steps, needsPoints: verdicts[mask] === 1 };
  }

  brackets.sort((x, y) => y.chance - x.chance || x.mask - y.mask);
  if (brackets.length > MAX_LISTED_BRACKETS) brackets.length = MAX_LISTED_BRACKETS;

  return {
    gameIds: open.map((g) => g.id),
    total: 1 << k,
    inCount,
    pointsCount,
    brackets,
    ownGameIds: ownGames.map((i) => open[i].id),
    buckets: [...buckets.values()].sort(
      (x, y) => y.results.split('W').length - x.results.split('W').length || y.results.localeCompare(x.results),
    ),
    mustHappen,
    plan,
  };
}

export interface TiebreakOutlook {
  /** Teams that could finish with the same record. */
  rivals: Array<{ teamId: string; /** Rival points minus this team's points. */ lead: number }>;
}

export function tiebreakOutlook(
  baseline: readonly BaselineTeam[],
  games: readonly Game[],
  teamId: string,
): TiebreakOutlook {
  const real = currentStandings(baseline, games);
  const openCount = (id: string) =>
    games.filter((g) => g.status !== 'final' && (g.teamAId === id || g.teamBId === id)).length;
  const range = (id: string) => {
    const low = real[id].wins + real[id].ties / 2;
    return [low, low + openCount(id)];
  };
  const [myLow, myHigh] = range(teamId);
  const rivals = baseline
    .filter((t) => t.id !== teamId)
    .filter((t) => {
      const [low, high] = range(t.id);
      return high >= myLow && low <= myHigh;
    })
    .map((t) => ({ teamId: t.id, lead: real[t.id].pf - real[teamId].pf }))
    .sort((x, y) => x.lead - y.lead);
  return { rivals };
}
