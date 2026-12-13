/**
 * Server-side loading of the league. Real names live only in the database.
 * `LEAGUE_DATA_URL` points at a read-only endpoint that returns the league as
 * JSON, and `LEAGUE_DATA_KEY` is the key it expects. Without the URL the app
 * shows the made-up sample league. Both are host settings, never in Git.
 */
import { SAMPLE_LEAGUE } from '../data/sampleLeague';
import { validateLeague } from './season';
import type { Game, LeagueData, LiveSide, LiveWeek, RosterOutlook, TeamInfo, Trade, TradeSide, TradedPlayer, TradeTake } from './types';

/** How often the live site checks for new scores, in seconds. */
export const REFRESH_SECONDS = 60;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function isTeam(value: unknown): value is TeamInfo {
  return isObject(value) && isText(value.id) && isText(value.name) && typeof value.manager === 'string';
}

function isGame(value: unknown): value is Game {
  return (
    isObject(value) &&
    isText(value.id) &&
    isNumber(value.week) &&
    isText(value.teamAId) &&
    isText(value.teamBId) &&
    (value.status === 'upcoming' || value.status === 'live' || value.status === 'final') &&
    isNumber(value.scoreA) &&
    isNumber(value.scoreB)
  );
}

/** The outlook is optional. Anything incomplete is ignored rather than half used. */
export function isOutlook(value: unknown, teamIds: readonly string[]): value is RosterOutlook {
  if (!isObject(value) || !isText(value.asOf) || !isNumber(value.historyWeight)) return false;
  if (value.historyWeight < 0 || value.historyWeight > 1) return false;
  const teams = value.teams;
  return (
    isObject(teams) &&
    teamIds.every((id) => {
      const t = teams[id];
      return isObject(t) && isNumber(t.roster) && isObject(t.weeks) && Object.values(t.weeks).every(isNumber);
    })
  );
}

function isLiveSide(value: unknown): value is LiveSide {
  if (!isObject(value) || !isNumber(value.rem) || !isNumber(value.sd) || !isObject(value.left)) return false;
  const left = value.left;
  return [left.live, left.sun, left.mon].every((n) => isNumber(n) && n >= 0);
}

/** The live picture is optional. If any team's part is malformed, none of it is used. */
export function parseLiveWeek(value: unknown, teamIds: readonly string[]): LiveWeek | undefined {
  if (!isObject(value) || !isNumber(value.week) || !isText(value.asOf) || !isObject(value.teams)) return undefined;
  const teams = value.teams;
  if (!Object.keys(teams).every((id) => teamIds.includes(id) && isLiveSide(teams[id]))) return undefined;
  return { week: value.week, asOf: value.asOf, teams: teams as Record<string, LiveSide> };
}

function isTradedPlayer(value: unknown): value is TradedPlayer {
  return (
    isObject(value) &&
    isText(value.name) &&
    isText(value.pos) &&
    (value.ppg === null || Number.isFinite(value.ppg)) &&
    Number.isFinite(value.sinceGames) &&
    Number.isFinite(value.sincePoints)
  );
}

/** A side is graded only when every part of the grade is present and sound. */
export function isGraded(side: TradeSide): boolean {
  const edge = side.edge;
  return (
    isText(side.grade) &&
    isObject(edge) &&
    [edge.players, edge.picks, edge.total].every((n) => Number.isFinite(n)) &&
    Array.isArray(side.players) &&
    side.players.every(isTradedPlayer)
  );
}

/** A take is optional. Anything malformed is dropped and the trade keeps its plain headline. */
function parseTake(value: unknown): TradeTake | undefined {
  if (!isObject(value) || !isText(value.headline) || !Array.isArray(value.body) || !value.body.every(isText)) return undefined;
  const grades = isObject(value.grades) && Object.values(value.grades).every(isText) ? (value.grades as Record<string, string>) : undefined;
  return {
    headline: value.headline,
    body: value.body as string[],
    ...(grades ? { grades } : {}),
    ...(isText(value.curve) ? { curve: value.curve } : {}),
  };
}

function isTrade(value: unknown): value is Trade {
  return (
    isObject(value) &&
    isText(value.id) &&
    isText(value.date) &&
    (value.status === 'completed' || value.status === 'vetoed') &&
    Array.isArray(value.sides) &&
    value.sides.every((s) => isObject(s) && isText(s.teamId) && Array.isArray(s.receives) && s.receives.every(isText))
  );
}

/** "Through Week N" for the last week whose games are all final, so the header follows the scores by itself. */
export function throughLabel(games: readonly Game[]): string | null {
  const weeks = [...new Set(games.map((g) => g.week))].sort((x, y) => x - y);
  let through: number | null = null;
  for (const w of weeks) {
    if (games.filter((g) => g.week === w).every((g) => g.status === 'final')) through = w;
    else break;
  }
  return through === null ? null : `Through Week ${through}`;
}

/** Throws with a plain explanation when the data can't be trusted. */
export function parseLeague(value: unknown): LeagueData {
  if (!isObject(value)) throw new Error('League data is not an object.');
  const { updatedLabel, teams, games, trades } = value;
  if (!Array.isArray(teams) || teams.length !== 12 || !teams.every(isTeam)) {
    throw new Error('League data needs exactly 12 well-formed teams.');
  }
  if (!Array.isArray(games) || !games.every(isGame)) throw new Error('League data has a malformed game.');
  if (!Array.isArray(trades) || !trades.every(isTrade)) throw new Error('League data has a malformed trade.');
  // Database nulls mean "not set".
  const cleaned = games.map((g) => {
    const copy: Game = { ...g };
    if (!isNumber(copy.doneA)) delete copy.doneA;
    if (!isNumber(copy.doneB)) delete copy.doneB;
    if (!isText(copy.slot)) delete copy.slot;
    return copy;
  });
  const live = parseLiveWeek(value.liveWeek, teams.map((t) => t.id));
  // Only games that are under way use it. Once a game is final or hasn't started, it is ignored.
  if (live) {
    for (const g of cleaned) {
      if (g.week !== live.week || g.status !== 'live') continue;
      if (live.teams[g.teamAId]) g.liveA = live.teams[g.teamAId];
      if (live.teams[g.teamBId]) g.liveB = live.teams[g.teamBId];
    }
  }
  const problems = validateLeague({ teams, games: cleaned });
  // A live game missing its starter count still renders, so it only warns.
  const fatal = problems.filter((p) => !p.includes('starters'));
  if (fatal.length) throw new Error(`League data problems: ${fatal.join(' ')}`);
  for (const p of problems) console.warn(p);
  return {
    updatedLabel: throughLabel(cleaned) ?? (isText(updatedLabel) ? updatedLabel : ''),
    teams,
    games: cleaned,
    trades: isObject(value.takes)
      ? trades.map((t) => {
          const take = parseTake((value.takes as Record<string, unknown>)[t.id]);
          return take ? { ...t, take } : t;
        })
      : trades,
    outlook: isOutlook(value.outlook, teams.map((t) => t.id)) ? value.outlook : undefined,
    live: live && cleaned.some((g) => g.week === live.week && g.status === 'live') ? live : undefined,
    isSample: false,
  };
}

export async function getLeagueData(): Promise<LeagueData> {
  const url = process.env.LEAGUE_DATA_URL;
  if (!url) return SAMPLE_LEAGUE;
  const key = process.env.LEAGUE_DATA_KEY;
  const response = await fetch(url, {
    headers: key ? { Authorization: `Bearer ${key}` } : undefined,
    next: { revalidate: REFRESH_SECONDS },
  });
  // Throwing keeps the last good page online instead of swapping in sample data.
  if (!response.ok) throw new Error(`League data request failed with status ${response.status}.`);
  return parseLeague(await response.json());
}
