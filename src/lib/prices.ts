import {
  describeBet,
  GAME_EXTRA_MARKETS,
  GAME_MARKETS,
  MARKET_TITLES,
  WEEK_MARKETS,
  type BoardLine,
  type Market,
  type OddsLogRow,
} from './book';
import { formatLine, formatPrice } from './odds';
import type { Game } from './types';

/** A price and the number it is on, if it has one. */
export interface Quote {
  line: number | null;
  price: number;
}

/** One selection a bettor can tap, with where it opened and where it is now. */
export interface PriceSide {
  key: string;
  label: string;
  open: Quote;
  now: Quote;
  moved: boolean;
}

export type PriceSection = 'games' | 'props' | 'futures';

/** A balanced line (both sides of a spread, say) is one row; every other selection is its own. */
export interface PriceRow {
  id: string;
  section: PriceSection;
  market: Market;
  title: string;
  detail: string;
  sides: PriceSide[];
  moved: boolean;
  /** How many times the board moved this line, and when it last did. */
  moves: number;
  lastAt: string | null;
}

const TWO_SIDED: readonly Market[] = ['moneyline', 'spread', 'total'];
const ANSWERS = ['yes', 'no', 'over', 'under'];
const SPREADS: readonly Market[] = ['spread', 'alt_spread'];

/** "−3.5 −110", or just the price when there is no number. */
export function quoteText(market: Market, q: Quote): string {
  const number = q.line === null ? '' : `${SPREADS.includes(market) ? formatLine(q.line) : String(q.line)} `;
  return `${number}${formatPrice(q.price)}`;
}

function sectionOf(line: BoardLine): PriceSection {
  if (line.gameId && ([...GAME_MARKETS, ...GAME_EXTRA_MARKETS] as readonly string[]).includes(line.market)) return 'games';
  if ((WEEK_MARKETS as readonly string[]).includes(line.market)) return 'props';
  return 'futures';
}

/** Every line on the board with its opening and current price, balanced lines combined. */
export function priceRows(
  board: readonly BoardLine[],
  log: readonly OddsLogRow[],
  games: readonly Game[],
  week: number,
  name: (teamId: string) => string,
): PriceRow[] {
  const updates = new Map<string, { count: number; at: string }>();
  for (const r of log) {
    const seen = updates.get(r.key);
    if (!seen) updates.set(r.key, { count: 1, at: r.at });
    else {
      seen.count += 1;
      if (r.at > seen.at) seen.at = r.at;
    }
  }

  const groups = new Map<string, BoardLine[]>();
  for (const l of board) {
    const id =
      l.gameId && TWO_SIDED.includes(l.market)
        ? `${l.market}:${l.gameId}`
        : !l.gameId && ANSWERS.includes(l.pick)
          ? `${l.market}::${l.line ?? ''}`
          : l.key;
    const list = groups.get(id);
    if (list) list.push(l);
    else groups.set(id, [l]);
  }

  const rows: PriceRow[] = [];
  for (const [id, lines] of groups) {
    const first = lines[0];
    const side = (l: BoardLine): PriceSide => {
      const open: Quote = { line: l.openLine ?? l.line, price: l.open ?? l.price };
      const now: Quote = { line: l.line, price: l.price };
      const text = describeBet(l, week, games, name);
      const label =
        l.market === 'moneyline' || l.market === 'spread'
          ? name(l.pick)
          : ANSWERS.includes(l.pick)
            ? l.pick[0].toUpperCase() + l.pick.slice(1)
            : text.title;
      return { key: l.key, label, open, now, moved: open.price !== now.price || open.line !== now.line };
    };
    const sides = lines.map(side);
    const combined = lines.length > 1;
    const text = describeBet(first, week, games, name);
    const game = first.gameId ? games.find((g) => g.id === first.gameId) : undefined;
    const seen = lines.map((l) => updates.get(l.key)).filter((u): u is { count: number; at: string } => u !== undefined);
    rows.push({
      id,
      section: sectionOf(first),
      market: first.market,
      title: combined ? MARKET_TITLES[first.market] : text.title,
      detail: combined ? (game ? `${name(game.teamAId)} vs ${name(game.teamBId)}` : text.detail) : text.detail,
      sides,
      moved: sides.some((s) => s.moved),
      moves: seen.reduce((most, u) => Math.max(most, u.count), 0),
      lastAt: seen.reduce<string | null>((latest, u) => (latest === null || u.at > latest ? u.at : latest), null),
    });
  }
  return rows;
}

const cell = (value: string | number | null): string => {
  const text = value === null ? '' : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** Open and current price for every selection, as a CSV for a spreadsheet. */
export function priceCsv(rows: readonly PriceRow[], week: number): string {
  const head = ['week', 'section', 'market', 'detail', 'selection', 'open_line', 'open_price', 'now_line', 'now_price', 'moves'];
  const body = rows.flatMap((r) =>
    r.sides.map((s) =>
      [week, r.section, MARKET_TITLES[r.market], r.detail, s.label, s.open.line, s.open.price, s.now.line, s.now.price, r.moves]
        .map(cell)
        .join(','),
    ),
  );
  return [head.join(','), ...body].join('\n') + '\n';
}
