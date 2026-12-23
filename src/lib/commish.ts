/** What the commissioner's screens work from: one fetch, and the arithmetic done on it in the browser. */
import type { AdminPerson, BetFactRow, Market } from './book';

/** A line whose price moved, from betting or from a re-post. */
export interface MoveRow {
  key: string;
  market: Market;
  gameId: string | null;
  pick: string;
  line: number | null;
  /** The price now. */
  price: number;
  /** The price this board opened at. */
  open: number;
  openLine: number | null;
  /** The price the previous board for the week opened at, when there was one. */
  prevOpen: number | null;
  prevLine: number | null;
  /** On this board and not on the last one. */
  isNew: boolean;
  /** Bets taken on it since this board went up. */
  bets: number;
}

export type CommishPerson = Omit<AdminPerson, 'bets' | 'open'>;

export interface CommishData {
  now: string;
  bets: BetFactRow[];
  people: CommishPerson[];
  posts: Array<{ id: number; week: number; postedAt: string; lines: number }>;
  moves: { hasPrev: boolean; added: number; removed: number; rows: MoveRow[] };
}

/** A visit count row: team (null when unknown), the commissioner's own devices flagged, screen, day. */
export interface UsageRow {
  team: string | null;
  me: boolean;
  screen: string;
  day: string;
  views: number;
  devices: number;
  last_at: string;
}

/** Bets placed within this long of the one before belong to the same sitting. */
export const SESSION_GAP_MS = 30 * 60_000;

export interface PersonSummary {
  teamId: string;
  claimed: boolean;
  lastLoginAt: string | null;
  lastSeenAt: string | null;
  logins: number;
  devices: number;
  bets: number;
  /** Stake riding on bets not yet decided, and how many bets that is. */
  openStake: number;
  openBets: number;
  /** The most recent sitting: its stake, bet count and when it began. */
  sessionStake: number;
  sessionBets: number;
  sessionAt: string | null;
  totalStake: number;
  /** What the bettor is up or down on decided bets. */
  net: number;
}

const stakeOf = (r: BetFactRow) => (r.free ? 0 : r.stake);

/** The bets in each person's latest sitting. */
export function lastSessions(bets: readonly BetFactRow[]): Map<string, { ids: Set<number>; startedAt: string }> {
  const byTeam = new Map<string, BetFactRow[]>();
  for (const r of bets) {
    if (r.voided) continue;
    const list = byTeam.get(r.team_id) ?? [];
    list.push(r);
    byTeam.set(r.team_id, list);
  }
  const out = new Map<string, { ids: Set<number>; startedAt: string }>();
  for (const [team, list] of byTeam) {
    const sorted = [...list].sort((a, b) => b.placed_at.localeCompare(a.placed_at));
    const ids = new Set<number>([sorted[0].bet_id]);
    let startedAt = sorted[0].placed_at;
    for (let i = 1; i < sorted.length; i++) {
      if (new Date(startedAt).getTime() - new Date(sorted[i].placed_at).getTime() > SESSION_GAP_MS) break;
      ids.add(sorted[i].bet_id);
      startedAt = sorted[i].placed_at;
    }
    out.set(team, { ids, startedAt });
  }
  return out;
}

export function summarizePeople(people: readonly CommishPerson[], bets: readonly BetFactRow[]): PersonSummary[] {
  const sessions = lastSessions(bets);
  return people.map((p) => {
    const mine = bets.filter((r) => r.team_id === p.teamId && !r.voided);
    const open = mine.filter((r) => r.result === 'open');
    const session = sessions.get(p.teamId);
    const inSession = session ? mine.filter((r) => session.ids.has(r.bet_id)) : [];
    return {
      teamId: p.teamId,
      claimed: p.claimed,
      lastLoginAt: p.lastLoginAt,
      lastSeenAt: p.lastSeenAt,
      logins: p.logins,
      devices: p.devices,
      bets: mine.length,
      openStake: open.reduce((a, r) => a + stakeOf(r), 0),
      openBets: open.length,
      sessionStake: inSession.reduce((a, r) => a + stakeOf(r), 0),
      sessionBets: inSession.length,
      sessionAt: session?.startedAt ?? null,
      totalStake: mine.reduce((a, r) => a + stakeOf(r), 0),
      net: mine.reduce((a, r) => a + (r.result !== 'open' && r.result !== 'void' ? (r.net ?? 0) : 0), 0),
    };
  });
}

/** Probability a price implies, house edge included. */
export const impliedOf = (price: number): number => (price < 0 ? -price / (100 - price) : 100 / (price + 100));

/** How far a price moved, in points of chance. Positive means the pick got likelier (shorter). */
export const shift = (from: number, to: number): number => impliedOf(to) - impliedOf(from);

// ---- Rosters -------------------------------------------------------------------------------------------------

export const POSITIONS = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'] as const;
export type Position = (typeof POSITIONS)[number];

export interface RosterPlayer {
  id?: number;
  teamId: string;
  name: string;
  pos: Position;
  nfl: string;
  tag: string;
  /** Expected points by week, as a string key: "16": 12.4. */
  weeks: Record<string, number>;
}

export interface RosterMeta {
  asOf: string;
  weeks: number[];
  /** The points a free-agent pickup is worth at each position, by week. */
  floors: Record<string, Record<Position, number>>;
  /** What each team's usual healthy lineup scores. A week's outlook is its lineup minus this. */
  typical: Record<string, number>;
}

export interface LineupSlot {
  name: string;
  pos: string;
  ev: number;
  /** A free-agent pickup stands in because nobody on the roster beats the floor. */
  waiver: boolean;
}

/** The best legal lineup: QB, 2 RB, 2 WR, TE, two RB/WR/TE flex, K and DEF. Mirrors scripts/project_rosters.py. */
export function bestLineup(players: readonly RosterPlayer[], week: string, floor: Record<Position, number>): { total: number; slots: LineupSlot[] } {
  const pool = players
    .map((p) => ({ name: p.name, pos: p.pos as string, ev: p.weeks[week] ?? 0 }))
    .sort((a, b) => b.ev - a.ev);
  let total = 0;
  const slots: LineupSlot[] = [];
  const take = (eligible: readonly string[], fallback: number) => {
    const at = pool.findIndex((p) => eligible.includes(p.pos) && p.ev > fallback);
    if (at >= 0) {
      const [p] = pool.splice(at, 1);
      total += p.ev;
      slots.push({ name: p.name, pos: p.pos, ev: p.ev, waiver: false });
    } else {
      total += fallback;
      slots.push({ name: 'Free agent', pos: eligible.join('/'), ev: fallback, waiver: true });
    }
  };
  for (const [pos, n] of [['QB', 1], ['RB', 2], ['WR', 2], ['TE', 1]] as const) {
    for (let i = 0; i < n; i++) take([pos], floor[pos]);
  }
  const flexFloor = Math.max(floor.RB, floor.WR, floor.TE);
  for (let i = 0; i < 2; i++) take(['RB', 'WR', 'TE'], flexFloor);
  take(['K'], floor.K);
  take(['DEF'], floor.DEF);
  return { total, slots };
}

/** The team's expected score for the week against its usual one, plus any manual points, to two places. */
export function weekOutlook(
  players: readonly RosterPlayer[],
  meta: RosterMeta,
  teamId: string,
  week: string,
  adjust: number,
): number {
  const floor = meta.floors[week];
  if (!floor) return adjust;
  return Math.round((bestLineup(players, week, floor).total - (meta.typical[teamId] ?? 0) + adjust) * 100) / 100;
}

// ---- Words for times -----------------------------------------------------------------------------------------

/** "5 min ago", "3 hr ago", "2 days ago". */
export function agoWords(iso: string | null, nowMs: number = Date.now()): string {
  if (!iso) return 'Never';
  const minutes = Math.max(0, Math.round((nowMs - new Date(iso).getTime()) / 60_000));
  if (minutes < 2) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.round(hours / 24);
  return `${days} ${days === 1 ? 'day' : 'days'} ago`;
}

/** "in 41 hr", "in 12 min", or "closed". */
export function untilWords(iso: string, nowMs: number = Date.now()): string {
  const minutes = Math.round((new Date(iso).getTime() - nowMs) / 60_000);
  if (minutes <= 0) return 'closed';
  if (minutes < 60) return `in ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `in ${hours} hr`;
  return `in ${Math.round(hours / 24)} days`;
}
