/**
 * Wonk Football League simulation engine. Pure TypeScript, no dependencies.
 *
 *   A. Bayesian team strength, live-game updating and win probability (actual scores only)
 *   B. Correlated Monte Carlo season, playoff and consolation simulator
 *   C. Deterministic clinch / elimination engine (exhaustive over W/L outcomes)
 */
import { officialSlotProb, playBracket, BRACKET_IDS, SLOTS, SLOT_WEEK, type OfficialSlots } from './bracketShape';
import { BYE_SPOTS, PAYOUTS, PLAYOFF_SPOTS, STARTERS } from './rules';
import type { BaselineTeam, Game, LiveSide, RosterOutlook, Side } from './types';

export const DEFAULT_ITERATIONS = 15_000;
export const DEFAULT_SEED = 2026;
export const MAX_REJECTION_ATTEMPTS = 60;
/** Winning margin used when rejection sampling gives up and shifts the draw. */
export const MIN_MARGIN = 0.01;
/** A conditional probability needs at least this many samples on each side. */
export const MIN_LEVERAGE_SAMPLES = 150;

export interface ModelSettings {
  /** Game-to-game standard deviation of one team's weekly score. */
  sigmaBase: number;
}

/**
 * The model uses actual scores only. Fantasy app projections are deliberately
 * left out: for future weeks they can count players who are on bye or not yet
 * swapped out of a lineup. The one exception is a game under way, where lineups
 * are locked: there our own player-level projections say what is left (see `LiveSide`).
 *
 * 23 points comes from a walk-forward backtest on Weeks 4-12, where it gave
 * well calibrated score ranges. Weighting recent weeks more heavily changed the
 * results too little to be worth it.
 */
export const DEFAULT_SETTINGS: ModelSettings = {
  sigmaBase: 23,
};

/** Games the person has picked: game id to winning side. */
export type Picks = Record<string, Side>;

export interface ResolvedGame extends Game {
  pick?: Side;
}

/** Layer picks on top of the real schedule. Final games ignore picks. */
export function applyPicks(games: readonly Game[], picks: Picks = {}): ResolvedGame[] {
  return games.map((g) => {
    const pick = picks[g.id];
    return pick && g.status !== 'final' ? { ...g, pick } : { ...g };
  });
}

export function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

/* ------------------------------------------------------------------ */
/* A. Win probability                                                  */
/* ------------------------------------------------------------------ */

/** Standard normal CDF, double precision (Hart's algorithm, as given by West 2005). */
export function normalCdf(x: number): number {
  const z = Math.abs(x);
  let tail = 0;
  if (z <= 37) {
    const e = Math.exp((-z * z) / 2);
    if (z < 7.07106781186547) {
      let n = 3.52624965998911e-2 * z + 0.700383064443688;
      n = n * z + 6.37396220353165;
      n = n * z + 33.912866078383;
      n = n * z + 112.079291497871;
      n = n * z + 221.213596169931;
      n = n * z + 220.206867912376;
      let d = 8.83883476483184e-2 * z + 1.75566716318264;
      d = d * z + 16.064177579207;
      d = d * z + 86.7807322029461;
      d = d * z + 296.564248779674;
      d = d * z + 637.333633378831;
      d = d * z + 793.826512519948;
      d = d * z + 440.413735824752;
      tail = (e * n) / d;
    } else {
      let f = z + 0.65;
      f = z + 4 / f;
      f = z + 3 / f;
      f = z + 2 / f;
      f = z + 1 / f;
      tail = e / f / 2.506628274631;
    }
  }
  return x > 0 ? 1 - tail : tail;
}

/**
 * Bayesian team strength: a normal-normal hierarchical model with empirical Bayes
 * estimates of the league-wide prior.
 *
 *   true strength     theta_i  ~ N(leagueMean, tau^2)
 *   each weekly score y_it     ~ N(theta_i, sigma^2)
 *
 * The posterior mean pulls each team's scoring average toward the league mean.
 * tau^2 (real spread between teams) is the spread of the averages minus the part
 * that weekly luck alone would produce. Later regular-season finals update it.
 */
export interface TeamStrength {
  /** Raw points per game. */
  ppg: number;
  /** Posterior mean of true weekly scoring strength. */
  mean: number;
  /** Posterior variance of that strength. */
  variance: number;
  /** Weight on the team's own average. The rest goes to the league mean. */
  reliability: number;
  /** Expected score for weeks the roster outlook covers. */
  weekly?: Record<number, number>;
}

/** A team's expected score in one week. */
export const meanFor = (strength: TeamStrength, week?: number): number =>
  (week === undefined ? undefined : strength.weekly?.[week]) ?? strength.mean;

/** Floor on tau^2 so a very bunched league never collapses to identical teams. */
const MIN_BETWEEN_TEAM_VARIANCE = 4;

export function estimateStrengths(
  teams: readonly BaselineTeam[],
  games: readonly Game[],
  sigma: number,
  outlook?: RosterOutlook,
): Record<string, TeamStrength> {
  const records = currentStandings(teams, games);
  const data = teams.map((t) => {
    const r = records[t.id];
    const played = Math.max(1, r.wins + r.losses + r.ties);
    return { id: t.id, played, ppg: r.pf / played };
  });
  const leagueMean = data.reduce((sum, d) => sum + d.ppg, 0) / data.length;
  const spread = data.reduce((sum, d) => sum + (d.ppg - leagueMean) ** 2, 0) / Math.max(1, data.length - 1);
  const luck = data.reduce((sum, d) => sum + (sigma * sigma) / d.played, 0) / data.length;
  const tau2 = Math.max(MIN_BETWEEN_TEAM_VARIANCE, spread - luck);

  const out: Record<string, TeamStrength> = {};
  for (const d of data) {
    const noise = (sigma * sigma) / d.played;
    const reliability = tau2 / (tau2 + noise);
    const fromScores = leagueMean + reliability * (d.ppg - leagueMean);
    out[d.id] = { ppg: d.ppg, mean: fromScores, variance: reliability * noise, reliability };
    const roster = outlook?.teams[d.id];
    if (!outlook || !roster) continue;
    // The baseline blends what the team has scored with what its roster looks
    // like now. Each covered week then moves by the full roster change.
    const w = outlook.historyWeight;
    const base = w * fromScores + (1 - w) * (leagueMean + roster.roster);
    out[d.id].mean = base;
    out[d.id].weekly = Object.fromEntries(
      Object.entries(roster.weeks).map(([week, change]) => [week, Math.max(0, base + change)]),
    );
  }
  return out;
}

export interface TeamProjection {
  /** Current points on the board. */
  score: number;
  /** Posterior expected points still to come. */
  muRem: number;
  /** Posterior standard deviation of the points still to come. */
  sigmaRem: number;
  /** score + muRem */
  expectedFinal: number;
}

/**
 * What a team is expected to score, before or during a game.
 *
 * Before kickoff a week's score is
 *
 *   y ~ N(theta, sigma^2),   theta ~ N(strength.mean, strength.variance)
 *
 * so the predictive variance is sigma^2 + strength.variance.
 *
 * During a game, `done` of the starters have finished, a share f = done / 10 of
 * the week. Their points are a noisy reading of f * theta with variance
 * f * sigma^2, which updates theta:
 *
 *   posterior mean = mean + v (score - f * mean) / (sigma^2 + f v)
 *   posterior var  = v sigma^2 / (sigma^2 + f v)
 *
 * Points already scored are banked in full and the other 1 - f of the lineup is
 * still to come. A hot start nudges the rest only slightly, because different
 * NFL players are mostly independent.
 */
export function projectTeam(
  strength: TeamStrength,
  score: number,
  done: number | undefined,
  status: Game['status'],
  settings: ModelSettings,
  week?: number,
  live?: LiveSide,
): TeamProjection {
  if (status === 'final') return { score, muRem: 0, sigmaRem: 0, expectedFinal: score };
  // A lineup we know the remaining players of beats a guess from the team's average.
  if (status === 'live' && live) {
    const rem = Math.max(0, live.rem);
    return { score, muRem: rem, sigmaRem: Math.max(0, live.sd), expectedFinal: score + rem };
  }

  const f = status === 'live' ? clamp((done ?? 0) / STARTERS, 0, 1) : 0;
  const banked = status === 'live' ? score : 0;
  const left = 1 - f;
  const sigma2 = settings.sigmaBase * settings.sigmaBase;
  const v = strength.variance;
  const before = meanFor(strength, week);
  const mean = before + (f > 0 ? (v * (banked - f * before)) / (sigma2 + f * v) : 0);
  const posteriorVar = (v * sigma2) / (sigma2 + f * v);

  const muRem = Math.max(0, left * mean);
  const sigmaRem = Math.sqrt(left * sigma2 + left * left * posteriorVar);
  return { score: banked, muRem, sigmaRem, expectedFinal: banked + muRem };
}

export interface GameModel {
  a: TeamProjection;
  b: TeamProjection;
  /** Model P(A wins), ignoring picks. */
  modelProbA: number;
  /** P(A wins) after a pick. This is what the simulator uses. */
  probA: number;
}

export function analyzeGame(
  g: ResolvedGame,
  strengthA: TeamStrength,
  strengthB: TeamStrength,
  settings: ModelSettings,
): GameModel {
  const a = projectTeam(strengthA, g.scoreA, g.doneA, g.status, settings, g.week, g.liveA);
  const b = projectTeam(strengthB, g.scoreB, g.doneB, g.status, settings, g.week, g.liveB);
  const mean = a.expectedFinal - b.expectedFinal;
  const sd = Math.hypot(a.sigmaRem, b.sigmaRem);
  const modelProbA = sd > 1e-9 ? normalCdf(mean / sd) : mean > 1e-9 ? 1 : mean < -1e-9 ? 0 : 0.5;
  let probA = modelProbA;
  if (g.status !== 'final' && g.pick) probA = g.pick === 'A' ? 1 : 0;
  return { a, b, modelProbA, probA };
}

/** E[Z | Z > -z] for a standard normal Z, which is pdf(z) / cdf(z). */
function inverseMills(z: number): number {
  const cdf = normalCdf(z);
  // Far in the tail both terms underflow; the ratio approaches -z.
  if (cdf < 1e-12) return -z;
  return Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI) / cdf;
}

/**
 * Expected final scores of both teams given who won. Picking an upset should
 * raise the underdog's expected points and lower the favourite's, because that
 * is what it takes for the upset to happen. This matters for the Points For
 * tiebreaker.
 */
export function expectedScoresGivenWinner(model: GameModel, winner: Side): [number, number] {
  const { a, b } = model;
  const sd = Math.hypot(a.sigmaRem, b.sigmaRem);
  if (sd < 1e-9) return [a.expectedFinal, b.expectedFinal];
  const sign = winner === 'A' ? 1 : -1;
  const lambda = inverseMills((sign * (a.expectedFinal - b.expectedFinal)) / sd);
  return [
    Math.max(a.score, a.expectedFinal + sign * ((a.sigmaRem * a.sigmaRem) / sd) * lambda),
    Math.max(b.score, b.expectedFinal - sign * ((b.sigmaRem * b.sigmaRem) / sd) * lambda),
  ];
}

/**
 * Chance that team A beats team B in a week that hasn't started. Each score is
 * drawn from Bayesian strength, and the uncertainty about that strength is added
 * to the weekly noise.
 */
export function playoffWinProb(a: TeamStrength, b: TeamStrength, sigma: number, week?: number): number {
  return normalCdf((meanFor(a, week) - meanFor(b, week)) / Math.sqrt(2 * sigma * sigma + a.variance + b.variance));
}

/* ------------------------------------------------------------------ */
/* B. Monte Carlo simulator                                            */
/* ------------------------------------------------------------------ */

/**
 * Seeded sfc32 generator with Marsaglia polar normals. Every game owns its own
 * stream, so changing one game never reshuffles the random draws of another.
 * Scenario comparisons therefore show real effects instead of reroll noise.
 */
export class Rng {
  // Typed arrays, not number fields: in Chrome, 32-bit integers stored on plain
  // objects get heap-allocated, which made the simulation about twice as slow.
  private readonly s = new Int32Array(4);
  private spare = 0;
  private hasSpare = false;

  constructor(seed: number, key: string) {
    let h = (2166136261 ^ seed) >>> 0;
    for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619) >>> 0;
    this.s[0] = 0x9e3779b9;
    this.s[1] = h;
    this.s[2] = Math.imul(h ^ 0x85ebca6b, 0xc2b2ae35);
    this.s[3] = 1;
    for (let i = 0; i < 15; i++) this.uniform();
  }

  uniform(): number {
    const s = this.s;
    const a = s[0];
    const b = s[1];
    const c = s[2];
    const d = s[3];
    const t = (((a + b) | 0) + d) | 0;
    s[3] = (d + 1) | 0;
    s[0] = b ^ (b >>> 9);
    s[1] = (c + (c << 3)) | 0;
    s[2] = (((c << 21) | (c >>> 11)) + t) | 0;
    return (t >>> 0) / 4294967296;
  }

  normal(): number {
    if (this.hasSpare) {
      this.hasSpare = false;
      return this.spare;
    }
    let u: number;
    let v: number;
    let s: number;
    do {
      u = this.uniform() * 2 - 1;
      v = this.uniform() * 2 - 1;
      s = u * u + v * v;
    } while (s >= 1 || s === 0);
    const f = Math.sqrt((-2 * Math.log(s)) / s);
    this.spare = v * f;
    this.hasSpare = true;
    return u * f;
  }
}

const Mode = { Free: 0, Final: 1, ForceA: 2, ForceB: 3 } as const;
type Mode = (typeof Mode)[keyof typeof Mode];

interface SimGame {
  id: string;
  a: number;
  b: number;
  mode: Mode;
  scoreA: number;
  scoreB: number;
  muA: number;
  muB: number;
  sdA: number;
  sdB: number;
  rng: Rng;
}

/** Room for every regular-season record in half-wins: 0 to 14 games, a win counting 2. */
const HALF_WIN_SLOTS = 29;

export interface TeamOdds {
  playoff: number;
  bye: number;
  /** Probability of each regular-season seed. Index 0 is the #1 seed. */
  seeds: number[];
  /** Probability of each final league place. Index 0 is champion, 11 is last. */
  places: number[];
  /** Probability of each regular-season record, counted in half-wins (a win is 2, a tie 1). */
  halfWins: number[];
  champion: number;
  /** Wins the consolation bracket (7th place). */
  consolationWin: number;
  /** Finishes 12th and owes the beer / hot dog mile. */
  lastPlace: number;
  expectedPayout: number;
}

export interface ConditionalOdds {
  playoffIfA: number;
  playoffIfB: number;
}

export interface GameSamples {
  id: string;
  isFinal: boolean;
  samplesA: number;
  samplesB: number;
  /** conditional[teamId] */
  conditional: Record<string, ConditionalOdds>;
}

/** A team's playoff chance for one combination of its own remaining results. */
export interface OwnPath {
  /** "WL" means wins its first remaining game and loses its second. */
  results: string;
  samples: number;
  playoff: number;
}

/** Chances behind the season specials. */
export interface SeasonSpecials {
  /** Most regular-season points, by team. */
  pointsLeader: Record<string, number>;
  /** Best regular-season record, by team. A tie at the top counts for every team in it. */
  recordLeader: Record<string, number>;
  /** Largest gap between regular-season finish and final league finish, by team. A tie counts for every team in it. */
  biggestMover: Record<string, number>;
  /** The 6th and 7th seeds finish with the same record. */
  cutOnPoints: number;
  /** A team with 8 or more wins misses the playoffs. */
  eightWinsMisses: number;
  topSeedWinsTitle: number;
  /** The 5 or 6 seed wins the title. */
  lowSeedWinsTitle: number;
  /** Neither of the top two seeds reaches the title game. */
  noByeTeamInFinal: number;
  /** Title game pairings, most likely first. Ids are in id order. */
  finals: Array<{ teamIds: [string, string]; p: number }>;
}

export interface SimulationResult {
  iterations: number;
  season: SeasonSpecials;
  teams: Record<string, TeamOdds>;
  games: GameSamples[];
  ownPaths: Record<string, OwnPath[]>;
}

export interface SimulationOptions {
  iterations?: number;
  seed?: number;
  /** Playoff games that are final or in progress. */
  official?: OfficialSlots;
  /** Roster-based expectations for coming weeks. */
  outlook?: RosterOutlook;
}

export function simulateSeason(
  teams: readonly BaselineTeam[],
  schedule: readonly ResolvedGame[],
  settings: ModelSettings,
  options: SimulationOptions = {},
): SimulationResult {
  const iterations = options.iterations ?? DEFAULT_ITERATIONS;
  const seed = options.seed ?? DEFAULT_SEED;
  const official = options.official ?? {};
  const n = teams.length;
  const index = new Map(teams.map((t, i) => [t.id, i]));
  const strengths = estimateStrengths(teams, schedule, settings.sigmaBase, options.outlook);

  const games: SimGame[] = schedule.map((g) => {
    const a = index.get(g.teamAId);
    const b = index.get(g.teamBId);
    if (a === undefined || b === undefined) throw new Error(`Unknown team in game ${g.id}`);
    const model = analyzeGame(g, strengths[teams[a].id], strengths[teams[b].id], settings);
    let mode: Mode = Mode.Free;
    if (g.status === 'final') mode = Mode.Final;
    else if (g.pick) mode = g.pick === 'A' ? Mode.ForceA : Mode.ForceB;
    return {
      id: g.id,
      a,
      b,
      mode,
      scoreA: model.a.score,
      scoreB: model.b.score,
      muA: model.a.muRem,
      muB: model.b.muRem,
      sdA: model.a.sigmaRem,
      sdB: model.b.sigmaRem,
      rng: new Rng(seed, g.id),
    };
  });
  const gameCount = games.length;

  // Each team's undecided games, for the "win both / split / lose both" odds.
  const ownGames: number[][] = teams.map((_, i) =>
    games.flatMap((g, k) => (g.mode !== Mode.Final && (g.a === i || g.b === i) ? [k] : [])),
  );
  const ownSamples = ownGames.map((list) => new Float64Array(1 << list.length));
  const ownPlayoff = ownGames.map((list) => new Float64Array(1 << list.length));

  // Wins are stored in half-wins so that a tie counts as 1 and a win as 2.
  const baseHalfWins = Int32Array.from(teams, (t) => 2 * t.wins + t.ties);
  const basePF = Float64Array.from(teams, (t) => t.pf);

  const halfWins = new Int32Array(n);
  const pf = new Float64Array(n);
  const key = new Float64Array(n);
  const order = new Int32Array(n);
  const rankOf = new Int32Array(n);

  const seedCounts = new Float64Array(n * n);
  const placeCounts = new Float64Array(n * n);
  const winCounts = new Float64Array(n * HALF_WIN_SLOTS);
  const recordLeader = new Float64Array(n);
  const biggestMover = new Float64Array(n);
  const moved = new Int32Array(n);

  const outcome = new Int8Array(gameCount);
  const samplesA = new Int32Array(gameCount);
  const samplesB = new Int32Array(gameCount);
  const playoffA = new Int32Array(gameCount * n);
  const playoffB = new Int32Array(gameCount * n);

  // Playoff games: one uniform draw against a precomputed matchup probability,
  // worked out for the week each bracket game is played.
  const beatsInWeek = (week: number) => {
    const table = new Float64Array(n * n);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        table[i * n + j] = playoffWinProb(strengths[teams[i].id], strengths[teams[j].id], settings.sigmaBase, week);
      }
    }
    return table;
  };
  const byWeek = new Map([15, 16, 17].map((week) => [week, beatsInWeek(week)]));
  const beats = Object.fromEntries(SLOTS.map((slot) => [slot, byWeek.get(SLOT_WEEK[slot])!]));
  const pointsLeader = new Float64Array(n);
  const finals = new Float64Array(n * n);
  let cutOnPoints = 0;
  let eightWinsMisses = 0;
  let topSeedWinsTitle = 0;
  let lowSeedWinsTitle = 0;
  let noByeTeamInFinal = 0;
  const playoffRng = new Rng(seed, 'playoffs');
  const hasOfficial = Object.keys(official).length > 0;


  for (let it = 0; it < iterations; it++) {
    halfWins.set(baseHalfWins);
    pf.set(basePF);

    for (let k = 0; k < gameCount; k++) {
      const game = games[k];
      let totalA = game.scoreA;
      let totalB = game.scoreB;

      if (game.mode !== Mode.Final) {
        const rng = game.rng;
        if (game.mode === Mode.Free) {
          totalA += Math.max(0, game.muA + game.sdA * rng.normal());
          totalB += Math.max(0, game.muB + game.sdB * rng.normal());
        } else {
          // Conditional sampling: redraw until the picked side wins.
          const aMustWin = game.mode === Mode.ForceA;
          let xa = 0;
          let xb = 0;
          let satisfied = false;
          for (let attempt = 0; attempt < MAX_REJECTION_ATTEMPTS && !satisfied; attempt++) {
            xa = Math.max(0, game.muA + game.sdA * rng.normal());
            xb = Math.max(0, game.muB + game.sdB * rng.normal());
            const diff = game.scoreA + xa - (game.scoreB + xb);
            satisfied = aMustWin ? diff > 0 : diff < 0;
          }
          totalA = game.scoreA + xa;
          totalB = game.scoreB + xb;
          if (!satisfied) {
            // Minimum-margin shift. The gap is split in proportion to each
            // side's variance (the conditional mean of two normals given their
            // difference). Neither side can drop below its points already scored.
            const gap = (aMustWin ? totalB - totalA : totalA - totalB) + MIN_MARGIN;
            const varW = aMustWin ? game.sdA * game.sdA : game.sdB * game.sdB;
            const varL = aMustWin ? game.sdB * game.sdB : game.sdA * game.sdA;
            const loserRemaining = aMustWin ? xb : xa;
            const share = varW + varL > 0 ? varL / (varW + varL) : 0;
            const lower = Math.min(gap * share, loserRemaining);
            const raise = gap - lower;
            if (aMustWin) {
              totalA += raise;
              totalB -= lower;
            } else {
              totalB += raise;
              totalA -= lower;
            }
          }
        }
      }

      pf[game.a] += totalA;
      pf[game.b] += totalB;
      if (totalA > totalB) {
        halfWins[game.a] += 2;
        outcome[k] = 1;
      } else if (totalB > totalA) {
        halfWins[game.b] += 2;
        outcome[k] = -1;
      } else {
        halfWins[game.a] += 1;
        halfWins[game.b] += 1;
        outcome[k] = 0;
      }
    }

    // Rank by wins, then Points For. PF is always far below 1e6, so one
    // composite number preserves that ordering. Insertion sort suits 12 teams.
    for (let i = 0; i < n; i++) {
      key[i] = halfWins[i] * 1e6 + pf[i];
      let j = i - 1;
      while (j >= 0 && key[order[j]] < key[i]) {
        order[j + 1] = order[j];
        j--;
      }
      order[j + 1] = i;
    }
    for (let r = 0; r < n; r++) {
      const t = order[r];
      rankOf[t] = r;
      seedCounts[t * n + r] += 1;
    }

    let leader = 0;
    for (let i = 1; i < n; i++) if (pf[i] > pf[leader]) leader = i;
    pointsLeader[leader]++;
    const bestRecord = halfWins[order[0]];
    for (let i = 0; i < n; i++) {
      winCounts[i * HALF_WIN_SLOTS + Math.min(halfWins[i], HALF_WIN_SLOTS - 1)]++;
      if (halfWins[i] === bestRecord) recordLeader[i]++;
    }
    // The best team left out is the 7th seed. Wins are counted in halves.
    if (halfWins[order[PLAYOFF_SPOTS - 1]] === halfWins[order[PLAYOFF_SPOTS]]) cutOnPoints++;
    if (halfWins[order[PLAYOFF_SPOTS]] >= 16) eightWinsMisses++;

    // Championship and consolation brackets. Positions are seeds (0 = #1 seed).
    let champion = 0;
    let runnerUp = 0;
    BRACKET_IDS.forEach((bracket, b) => {
      playBracket(
        b * PLAYOFF_SPOTS,
        (slot, top, bottom) => {
          let p = beats[slot][order[top] * n + order[bottom]];
          if (hasOfficial) {
            p = officialSlotProb(official, bracket, slot, teams[order[top]].id, teams[order[bottom]].id) ?? p;
          }
          return playoffRng.uniform() < p ? top : bottom;
        },
        (position, place) => {
          placeCounts[order[position] * n + place] += 1;
          moved[position] = Math.abs(position - place);
          if (place === 0) champion = position;
          else if (place === 1) runnerUp = position;
        },
      );
    });
    let farthest = 0;
    for (let i = 0; i < n; i++) if (moved[i] > farthest) farthest = moved[i];
    for (let i = 0; i < n; i++) if (moved[i] === farthest) biggestMover[order[i]]++;
    if (champion === 0) topSeedWinsTitle++;
    if (champion === 4 || champion === 5) lowSeedWinsTitle++;
    if (champion >= BYE_SPOTS && runnerUp >= BYE_SPOTS) noByeTeamInFinal++;
    finals[Math.min(order[champion], order[runnerUp]) * n + Math.max(order[champion], order[runnerUp])]++;

    for (let i = 0; i < n; i++) {
      const list = ownGames[i];
      if (!list.length) continue;
      let combo = 0;
      let tied = false;
      for (let j = 0; j < list.length; j++) {
        const result = outcome[list[j]];
        if (result === 0) tied = true;
        else if ((result === 1) === (games[list[j]].a === i)) combo |= 1 << j;
      }
      if (tied) continue;
      ownSamples[i][combo]++;
      if (rankOf[i] < PLAYOFF_SPOTS) ownPlayoff[i][combo]++;
    }

    // Conditional tallies for the rooting guide.
    for (let k = 0; k < gameCount; k++) {
      if (games[k].mode === Mode.Final || outcome[k] === 0) continue;
      const aWon = outcome[k] === 1;
      if (aWon) samplesA[k]++;
      else samplesB[k]++;
      const playoff = aWon ? playoffA : playoffB;
      for (let r = 0; r < PLAYOFF_SPOTS; r++) playoff[k * n + order[r]]++;
    }
  }

  const teamOdds: Record<string, TeamOdds> = {};
  const ownPaths: Record<string, OwnPath[]> = {};
  teams.forEach((team, i) => {
    const seeds = Array.from({ length: n }, (_, r) => seedCounts[i * n + r] / iterations);
    const places = Array.from({ length: n }, (_, r) => placeCounts[i * n + r] / iterations);
    const halfWinOdds = Array.from({ length: HALF_WIN_SLOTS }, (_, w) => winCounts[i * HALF_WIN_SLOTS + w] / iterations);
    const topN = (count: number) => {
      let total = 0;
      for (let r = 0; r < count; r++) total += seedCounts[i * n + r];
      return total / iterations;
    };
    teamOdds[team.id] = {
      playoff: topN(PLAYOFF_SPOTS),
      bye: topN(BYE_SPOTS),
      seeds,
      places,
      halfWins: halfWinOdds,
      champion: places[0],
      consolationWin: places[PLAYOFF_SPOTS],
      lastPlace: places[n - 1],
      expectedPayout: Object.entries(PAYOUTS).reduce((sum, [place, prize]) => sum + prize * places[Number(place) - 1], 0),
    };
    const size = ownGames[i].length;
    // Best record first: WW, WL, LW, LL.
    ownPaths[team.id] = size
      ? Array.from({ length: 1 << size }, (_, combo) => {
          const results = Array.from({ length: size }, (_, j) => ((combo >> j) & 1 ? 'W' : 'L')).join('');
          const samples = ownSamples[i][combo];
          return { results, samples, playoff: samples ? ownPlayoff[i][combo] / samples : 0 };
        }).sort((x, y) => y.results.split('W').length - x.results.split('W').length || y.results.localeCompare(x.results))
      : [];
  });

  const gameSamples: GameSamples[] = games.map((game, k) => {
    const conditional: Record<string, ConditionalOdds> = {};
    teams.forEach((team, i) => {
      const at = k * n + i;
      conditional[team.id] = {
        playoffIfA: samplesA[k] ? playoffA[at] / samplesA[k] : 0,
        playoffIfB: samplesB[k] ? playoffB[at] / samplesB[k] : 0,
      };
    });
    return {
      id: game.id,
      isFinal: game.mode === Mode.Final,
      samplesA: samplesA[k],
      samplesB: samplesB[k],
      conditional,
    };
  });

  const pairs: SeasonSpecials['finals'] = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (!finals[i * n + j]) continue;
      const [first, second] = [teams[i].id, teams[j].id].sort();
      pairs.push({ teamIds: [first, second], p: finals[i * n + j] / iterations });
    }
  }
  const specials: SeasonSpecials = {
    pointsLeader: Object.fromEntries(teams.map((t, i) => [t.id, pointsLeader[i] / iterations])),
    recordLeader: Object.fromEntries(teams.map((t, i) => [t.id, recordLeader[i] / iterations])),
    biggestMover: Object.fromEntries(teams.map((t, i) => [t.id, biggestMover[i] / iterations])),
    cutOnPoints: cutOnPoints / iterations,
    eightWinsMisses: eightWinsMisses / iterations,
    topSeedWinsTitle: topSeedWinsTitle / iterations,
    lowSeedWinsTitle: lowSeedWinsTitle / iterations,
    noByeTeamInFinal: noByeTeamInFinal / iterations,
    finals: pairs.sort((x, y) => y.p - x.p || x.teamIds.join().localeCompare(y.teamIds.join())),
  };

  return { iterations, season: specials, teams: teamOdds, games: gameSamples, ownPaths };
}

export interface RootingRow {
  gameId: string;
  /** Which side to root for. */
  rootFor: Side;
  /** Playoff chance if that side wins. */
  ifRight: number;
  /** Playoff chance if the other side wins. */
  ifWrong: number;
}

/** Other people's games that move this team's playoff chance, biggest first. */
export function rootingGuide(
  result: SimulationResult,
  games: readonly Game[],
  teamId: string,
): RootingRow[] {
  const rows: RootingRow[] = [];
  for (const sample of result.games) {
    const game = games.find((g) => g.id === sample.id);
    if (!game || sample.isFinal || game.teamAId === teamId || game.teamBId === teamId) continue;
    if (sample.samplesA < MIN_LEVERAGE_SAMPLES || sample.samplesB < MIN_LEVERAGE_SAMPLES) continue;
    const { playoffIfA: ifA, playoffIfB: ifB } = sample.conditional[teamId];
    const error = Math.sqrt((ifA * (1 - ifA)) / sample.samplesA + (ifB * (1 - ifB)) / sample.samplesB);
    // Skip swings that are inside simulation noise or too small to care about.
    if (Math.abs(ifA - ifB) <= Math.max(2 * error, 0.01)) continue;
    rows.push({ gameId: sample.id, rootFor: ifA > ifB ? 'A' : 'B', ifRight: Math.max(ifA, ifB), ifWrong: Math.min(ifA, ifB) });
  }
  return rows.sort((x, y) => y.ifRight - y.ifWrong - (x.ifRight - x.ifWrong));
}

/* ------------------------------------------------------------------ */
/* C. Deterministic clinch / elimination engine                        */
/* ------------------------------------------------------------------ */

export interface ClinchInfo {
  byeClinched: boolean;
  byeEliminated: boolean;
  playoffClinched: boolean;
  eliminated: boolean;
  /** Best and worst seed still mathematically possible (conservative). */
  bestSeed: number;
  worstSeed: number;
}

/**
 * Checks all 2^k win/loss combinations of the undecided games (at most 4,096).
 *
 * Points For is only trusted as a tiebreaker when it can no longer change, which
 * means every game involving both tied teams is final. Otherwise a tie on wins
 * is resolved against the team when testing for a clinch and in its favour when
 * testing for elimination, because no scoring margin is mathematically safe. The
 * engine can therefore be late to call a lock, but never calls one too early.
 *
 * Picks restrict the outcomes, so results describe the scenario on screen.
 * Remaining games are treated as having a winner. A future exact-to-the-
 * hundredth tie is not enumerated.
 */
export function computeClinch(
  teams: readonly BaselineTeam[],
  games: readonly ResolvedGame[],
): Record<string, ClinchInfo> {
  const n = teams.length;
  const index = new Map(teams.map((t, i) => [t.id, i]));
  const baseHalfWins = Int32Array.from(teams, (t) => 2 * t.wins + t.ties);
  const fixedPF = Float64Array.from(teams, (t) => t.pf);
  const pfIsFinal: boolean[] = teams.map(() => true);
  const open: Array<[number, number]> = [];

  for (const g of games) {
    const a = index.get(g.teamAId) as number;
    const b = index.get(g.teamBId) as number;
    if (g.status === 'final') {
      fixedPF[a] += g.scoreA;
      fixedPF[b] += g.scoreB;
      if (g.scoreA > g.scoreB) baseHalfWins[a] += 2;
      else if (g.scoreB > g.scoreA) baseHalfWins[b] += 2;
      else {
        baseHalfWins[a] += 1;
        baseHalfWins[b] += 1;
      }
      continue;
    }
    pfIsFinal[a] = false;
    pfIsFinal[b] = false;
    if (g.pick === 'A') baseHalfWins[a] += 2;
    else if (g.pick === 'B') baseHalfWins[b] += 2;
    else open.push([a, b]);
  }

  const best = new Int32Array(n).fill(n);
  const worst = new Int32Array(n).fill(1);
  const halfWins = new Int32Array(n);

  for (let mask = 0; mask < 1 << open.length; mask++) {
    halfWins.set(baseHalfWins);
    for (let g = 0; g < open.length; g++) halfWins[open[g][(mask >> g) & 1]] += 2;

    for (let t = 0; t < n; t++) {
      let surelyAhead = 0;
      let possiblyAhead = 0;
      for (let r = 0; r < n; r++) {
        if (r === t) continue;
        if (halfWins[r] > halfWins[t]) {
          surelyAhead++;
          possiblyAhead++;
        } else if (halfWins[r] === halfWins[t]) {
          // Compared to the hundredth, so floating point dust can't decide a tie.
          const gap = Math.round(fixedPF[r] * 100) - Math.round(fixedPF[t] * 100);
          if (pfIsFinal[r] && pfIsFinal[t] && gap !== 0) {
            if (gap > 0) {
              surelyAhead++;
              possiblyAhead++;
            }
          } else {
            possiblyAhead++;
          }
        }
      }
      if (surelyAhead + 1 < best[t]) best[t] = surelyAhead + 1;
      if (possiblyAhead + 1 > worst[t]) worst[t] = possiblyAhead + 1;
    }
  }

  const info: Record<string, ClinchInfo> = {};
  teams.forEach((team, t) => {
    info[team.id] = {
      byeClinched: worst[t] <= BYE_SPOTS,
      byeEliminated: best[t] > BYE_SPOTS,
      playoffClinched: worst[t] <= PLAYOFF_SPOTS,
      eliminated: best[t] > PLAYOFF_SPOTS,
      bestSeed: best[t],
      worstSeed: worst[t],
    };
  });
  return info;
}

export interface TeamRecord {
  wins: number;
  losses: number;
  ties: number;
  pf: number;
}

/** Record and PF including every final game after the baseline. */
export function currentStandings(teams: readonly BaselineTeam[], games: readonly Game[]): Record<string, TeamRecord> {
  const table: Record<string, TeamRecord> = {};
  for (const t of teams) table[t.id] = { wins: t.wins, losses: t.losses, ties: t.ties, pf: t.pf };
  for (const g of games) {
    if (g.status !== 'final') continue;
    const a = table[g.teamAId];
    const b = table[g.teamBId];
    a.pf += g.scoreA;
    b.pf += g.scoreB;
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
  return table;
}
