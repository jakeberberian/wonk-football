'use client';

import type { ReactNode } from 'react';
import { describeBet, lineKey, MARKET_TITLES, type BoardLine } from '../../lib/book';
import type { riskLimits } from '../../lib/bookmaker';
import { formatPrice } from '../../lib/odds';
import type { Game } from '../../lib/types';

const money = (value: number): string => `$${Math.round(value).toLocaleString('en-US')}`;
const percent = (value: number, digits = 0): string => `${(value * 100).toFixed(digits)}%`;

function ChartCard({ title, hint, children, id }: { title: string; hint?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section className="rounded-xl border border-line bg-card p-3" data-chart={id}>
      <h3 className="text-base font-extrabold leading-tight">{title}</h3>
      {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
      <div className="mt-2">{children}</div>
    </section>
  );
}

/** Every line that is down, shortened or running out of room, and why. */
export function RiskStatus({
  board,
  limits,
  games,
  name,
  held,
}: {
  board: readonly BoardLine[];
  limits: ReturnType<typeof riskLimits>;
  games: readonly Game[];
  name: (id: string) => string;
  held: readonly string[];
}) {
  const rows = board.filter((l) => l.suspended || l.room !== undefined || (l.open !== undefined && l.open !== l.price));
  const rules: Array<[string, string]> = [
    ['Limit per pool', `${money(limits.maxLiability)} games and champion, ${money(limits.maxPropLiability)} other`],
    ['Price shortens from', `${percent(limits.shortenFrom)} of the limit, by up to ${percent(limits.maxShorten)} of chance`],
    ['Line goes down at', `${percent(limits.dangerAt)} of the limit`],
    ['Heavy one-way money', `${money(limits.velocityStake)} net in ${limits.velocityMinutes} minutes`],
    ['Parlays together', money(limits.maxParlayLiability)],
  ];
  return (
    <ChartCard
      id="risk"
      title="Risk rules"
      hint={limits.enabled ? 'The rules are on. Change them under league_info, key book, field risk.' : 'The rules are off. Lines move on bets but nothing shortens or comes down by itself.'}
    >
      <dl className="grid grid-cols-1 gap-y-1 text-xs" data-risk-rules>
        {rules.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3">
            <dt className="text-muted">{label}</dt>
            <dd className="text-right font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <h4 className="mt-3 text-sm font-bold">Lines the rules have touched</h4>
      {rows.length ? (
        <ul data-risk-lines>
          {rows.slice(0, 20).map((l) => {
            const t = describeBet({ market: l.market, gameId: l.gameId, pick: l.pick, line: l.line }, 0, games, name);
            const state = held.includes(l.key) ? 'Held by you' : l.suspended ? 'Down' : l.open !== undefined && l.open !== l.price ? 'Moved' : 'Limited';
            return (
              <li key={lineKey(l.market, l.gameId, l.pick)} className="flex items-baseline justify-between gap-2 border-t border-line py-1.5 text-xs">
                <span className="min-w-0 truncate">
                  <b className="text-ink">{t.title}</b> <span className="text-muted">{MARKET_TITLES[l.market]}</span>
                </span>
                <span className="shrink-0 text-right tabular-nums text-muted">
                  <b className={l.suspended ? 'text-bad' : 'text-ink'}>{state}</b>
                  {l.open !== undefined && l.open !== l.price && ` · ${formatPrice(l.open)} → ${formatPrice(l.price)}`}
                  {l.room !== undefined && ` · room ${money(l.room)}`}
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-xs text-muted">None. Every line is at its posted price with full room.</p>
      )}
    </ChartCard>
  );
}
