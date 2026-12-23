/**
 * Which screen is showing, kept in the address after the # so that refreshing,
 * going back and sharing all land on the same place. Only opaque team ids go
 * into a link. Anything read from an address is untrusted and checked.
 */
import { BRACKET_IDS, type BracketId } from './bracketShape';

export const TAB_IDS = ['picks', 'path', 'bracket', 'odds', 'research'] as const;
export type TabId = (typeof TAB_IDS)[number];

export const RESEARCH_VIEWS = ['power', 'luck', 'scoring', 'results'] as const;
export type ResearchView = (typeof RESEARCH_VIEWS)[number];

export const PLAYOFF_VIEWS = ['challenge', 'bracket', 'odds', 'money'] as const;
export type PlayoffView = (typeof PLAYOFF_VIEWS)[number];

export const BRACKET_WEEKS = ['15', '16', '17'] as const;
export type BracketWeek = (typeof BRACKET_WEEKS)[number];

export interface ViewState {
  tab: TabId;
  /** The team shown on My Path. A link can point at any team's path. */
  pathTeam: string | null;
  bracket: BracketId;
  bracketWeek: BracketWeek;
  /** Which part of the Playoffs tab is open. */
  playoffs: PlayoffView;
  research: ResearchView;
  /** Week shown under Research results. Null means the latest. */
  resultsWeek: number | null;
}

export const DEFAULT_VIEW: ViewState = {
  tab: 'picks',
  pathTeam: null,
  bracket: 'playoff',
  bracketWeek: '15',
  playoffs: 'challenge',
  research: 'power',
  resultsWeek: null,
};

/**
 * The playoff week a visitor should land on: the first week with a bracket game still to play. If every
 * game entered is final, the week after the last one played, so the page moves on as soon as the next
 * week's games are entered. It stays on the last week once the final is played.
 */
export function currentBracketWeek(games: ReadonlyArray<{ week: number; slot?: string; status: string }>): BracketWeek {
  const bracket = games.filter((g) => g.slot);
  const open = bracket.filter((g) => g.status !== 'final').map((g) => g.week);
  const played = bracket.filter((g) => g.status === 'final').map((g) => g.week);
  const week = open.length ? Math.min(...open) : played.length ? Math.max(...played) + 1 : 15;
  return String(Math.min(17, Math.max(15, week))) as BracketWeek;
}

const oneOf = <T extends string>(list: readonly T[], value: string | undefined): T | undefined =>
  list.find((item) => item === value);

/** The part of the address after the #, without the #. */
export function formatHash(view: ViewState): string {
  const parts: string[] = [view.tab];
  if (view.tab === 'path' && view.pathTeam) parts.push(view.pathTeam);
  if (view.tab === 'bracket') parts.push(view.bracket, view.bracketWeek, view.playoffs);
  if (view.tab === 'research') {
    parts.push(view.research);
    if (view.research === 'results' && view.resultsWeek !== null) parts.push(String(view.resultsWeek));
  }
  return parts.join('/');
}

/** Reads an address back. Parts it doesn't mention keep their current value. */
export function parseHash(hash: string, current: ViewState, teamIds: readonly string[]): ViewState {
  const [first, second, third, fourth] = hash.replace(/^#/, '').split('/');
  // Links to the old League tab: Money moved into the playoffs, the rest into Research.
  if (first === 'league') {
    return second === 'money'
      ? { ...current, tab: 'bracket', playoffs: 'money' }
      : { ...current, tab: 'research', research: second === 'season' ? 'luck' : current.research };
  }
  const tab = oneOf(TAB_IDS, first) ?? 'picks';
  const next: ViewState = { ...current, tab };
  if (tab === 'path' && second && teamIds.includes(second)) next.pathTeam = second;
  if (tab === 'bracket') {
    next.bracket = oneOf(BRACKET_IDS, second) ?? current.bracket;
    next.bracketWeek = oneOf(BRACKET_WEEKS, third) ?? current.bracketWeek;
    next.playoffs = oneOf(PLAYOFF_VIEWS, fourth) ?? current.playoffs;
  }
  if (tab === 'research') {
    next.research = oneOf(RESEARCH_VIEWS, second) ?? current.research;
    if (next.research === 'results') {
      const week = Number(third);
      next.resultsWeek = Number.isInteger(week) && week >= 1 && week <= 17 ? week : null;
    }
  }
  return next;
}
