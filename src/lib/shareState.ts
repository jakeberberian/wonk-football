/**
 * Scenario sharing. Picks are packed into ?s= as base64url JSON. Only game ids
 * and opaque team ids go into a link. Anything read from a URL is untrusted, so
 * every field is checked against the real schedule.
 */
import { BRACKET_IDS, SLOTS, type SlotId } from './bracketShape';
import type { BracketPicks } from './bracket';
import type { Picks } from './simulator';
import type { Game, TeamInfo } from './types';

export const STATE_PARAM = 's';
const MAX_LENGTH = 4000;

export function encodeScenario(picks: Picks, bracket: BracketPicks): string {
  const packed = { v: 2, p: picks, b: bracket };
  // The payload is pure ASCII, so btoa is safe.
  return btoa(JSON.stringify(packed)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function decodeScenario(
  encoded: string,
  openGames: readonly Game[],
  teams: readonly TeamInfo[],
): { picks: Picks; bracket: BracketPicks } | null {
  if (!encoded || encoded.length > MAX_LENGTH) return null;
  try {
    const packed: unknown = JSON.parse(atob(encoded.replace(/-/g, '+').replace(/_/g, '/')));
    if (!isObject(packed) || packed.v !== 2) return null;
    const picks: Picks = {};
    const rawPicks = isObject(packed.p) ? packed.p : {};
    for (const g of openGames) {
      const side = rawPicks[g.id];
      if (g.status !== 'final' && (side === 'A' || side === 'B')) picks[g.id] = side;
    }
    const bracket: BracketPicks = {};
    const rawBracket = isObject(packed.b) ? packed.b : {};
    for (const bracketId of BRACKET_IDS) {
      for (const slot of SLOTS) {
        const id: SlotId = `${bracketId}-${slot}`;
        const teamId = rawBracket[id];
        if (typeof teamId === 'string' && teams.some((t) => t.id === teamId)) bracket[id] = teamId;
      }
    }
    return { picks, bracket };
  } catch {
    return null;
  }
}
