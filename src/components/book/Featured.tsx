'use client';

import { describeBet, type BoardLine, type FeaturedParlay } from '../../lib/book';
import { formatPrice } from '../../lib/odds';
import type { Game } from '../../lib/types';
import type { TeamLookup } from '../ui';

const TONES: Record<FeaturedParlay['tone'], { card: string; chip: string }> = {
  in: { card: 'border-in/40 bg-in-soft', chip: 'bg-in text-page' },
  bad: { card: 'border-bad/40 bg-bad-soft', chip: 'bg-bad text-page' },
  bye: { card: 'border-bye/40 bg-bye-soft', chip: 'bg-bye text-page' },
  accent: { card: 'border-accent/40 bg-accent-soft', chip: 'bg-accent text-page' },
  plain: { card: 'border-line bg-card', chip: 'bg-ink text-page' },
};

const SHOWN = 3;

/** One leg in a few words: "Dave's Dynasty +3.5", "Over 241.5 total points". */
function legWords(line: BoardLine, week: number, games: readonly Game[], name: (id: string) => string): string {
  return describeBet({ market: line.market, gameId: line.gameId, pick: line.pick, line: line.line }, week, games, name).title;
}

export type FeaturedCard = FeaturedParlay & { price: number };

/** Ready-made parlays as swipeable cards: what each one is, its legs, its price, and a tap to put it on the slip. */
export function Featured({
  cards,
  lines,
  week,
  games,
  teams,
  selected,
  onPick,
}: {
  cards: readonly FeaturedCard[];
  lines: readonly BoardLine[];
  week: number;
  games: readonly Game[];
  teams: TeamLookup;
  /** The card whose legs are exactly the slip right now. */
  selected: (card: FeaturedCard) => boolean;
  onPick: (card: FeaturedCard) => void;
}) {
  if (!cards.length) return null;
  const name = (id: string) => teams[id]?.name ?? id;
  return (
    <section aria-label="Ready-made parlays" data-featured-cards>
      <h3 className="pb-1 text-sm font-bold">Ready-made parlays</h3>
      <ul className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 sm:-mx-6 sm:px-6 [scrollbar-width:none]">
        {cards.map((card) => {
          const on = selected(card);
          const tone = TONES[card.tone];
          const legs = card.keys.flatMap((key) => {
            const line = lines.find((l) => l.key === key);
            return line ? [legWords(line, week, games, name)] : [];
          });
          return (
            <li key={card.id} className={`w-64 shrink-0 snap-start rounded-2xl border ${tone.card} ${on ? 'ring-2 ring-accent' : ''}`}>
              <button
                type="button"
                data-featured={card.id}
                aria-pressed={on}
                onClick={() => onPick(card)}
                className="flex h-full min-h-44 w-full flex-col justify-between gap-3 p-3 text-left"
              >
                <span className="block">
                  <span className="flex items-start justify-between gap-2">
                    <span className="min-w-0">
                      <span className="block text-base font-extrabold leading-tight">
                        <span aria-hidden className="mr-1.5">
                          {card.emoji}
                        </span>
                        {card.title}
                      </span>
                      <span className="block text-xs text-muted">{card.tagline}</span>
                    </span>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-extrabold ${tone.chip}`}>{legs.length} legs</span>
                  </span>
                  <span className="mt-2 block space-y-0.5 text-sm">
                    {legs.slice(0, SHOWN).map((leg) => (
                      <span key={leg} className="block truncate">
                        {leg}
                      </span>
                    ))}
                    {legs.length > SHOWN && <span className="block text-xs text-muted">+ {legs.length - SHOWN} more</span>}
                  </span>
                </span>
                <span className="flex items-end justify-between gap-2">
                  <span className="text-2xl font-extrabold tabular-nums leading-none">{formatPrice(card.price)}</span>
                  <span className={`rounded-full px-3 py-1.5 text-xs font-extrabold ${on ? 'bg-accent text-page' : 'bg-raised text-ink'}`}>
                    {on ? 'On your slip' : 'Add to slip'}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
