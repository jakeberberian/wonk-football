'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  describeBet,
  GAME_EXTRA_MARKETS,
  lineKey,
  MARKET_TITLES,
  sharpness,
  type BetFactRow,
  type BoardLine,
  type BookState,
  type ExposureParlays,
  type ExposurePick,
  type OddsLogRow,
} from '../../lib/book';
import {
  BET_CLASSES,
  buildPools,
  byMarket,
  CLASS_TITLES,
  handleByDay,
  parlayLegs,
  poolKey,
  resultsByWeek,
  riskLimits,
  simulateBook,
  type Pool,
} from '../../lib/bookmaker';
import { decimalOdds, formatPrice } from '../../lib/odds';
import type { Game } from '../../lib/types';
import type { TeamLookup } from '../ui';
import type { Act } from './Account';
import {
  ChartCard,
  DataTable,
  Histogram,
  Legend,
  LimitBar,
  money,
  percent,
  ResultBars,
  SERIES,
  signed,
  StackedColumns,
  StepLines,
} from './charts';

interface Data {
  picks: ExposurePick[];
  parlays: ExposureParlays;
  facts: BetFactRow[];
  log: OddsLogRow[];
  at: number;
}

const EMPTY_PARLAYS: ExposureParlays = { bets: 0, stake: 0, returns: 0, who: [] };

function Tile({ label, value, note, tone, id }: { label: string; value: string; note?: string; tone?: 'bad' | 'in'; id: string }) {
  return (
    <div className="rounded-xl border border-line bg-card p-3" data-kpi={id}>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className={`text-xl font-extrabold tabular-nums ${tone === 'bad' ? 'text-bad' : tone === 'in' ? 'text-in' : ''}`}>{value}</dd>
      {note && <p className="text-xs text-muted">{note}</p>}
    </div>
  );
}

/** The bookmaker's page: what the book is carrying, what could happen, and how it has done. Commissioner only. */
export function Bookmaker({
  state,
  teams,
  games,
  act,
}: {
  state: BookState;
  teams: TeamLookup;
  games: readonly Game[];
  act: Act;
}) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [exposure, fact, log] = await Promise.all([act('exposure'), act('betfact'), act('oddslog')]);
    const failed = exposure.error ?? fact.error ?? log.error;
    if (failed) {
      setError(failed);
      return;
    }
    setError('');
    setData({
      picks: exposure.lines ?? [],
      parlays: exposure.parlays ?? EMPTY_PARLAYS,
      facts: fact.bets ?? [],
      log: log.log ?? [],
      at: Date.now(),
    });
  }, [act]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const limits = useMemo(() => riskLimits(state.settings), [state.settings]);
  const board = useMemo(() => state.board?.lines ?? [], [state.board]);
  const name = useCallback((id: string) => teams[id]?.name ?? id, [teams]);
  const who = useCallback((id: string) => teams[id]?.manager ?? id, [teams]);

  const pools = useMemo(() => (data ? buildPools(data.picks, limits) : []), [data, limits]);
  const scenario = useMemo(
    () => (data ? simulateBook(data.picks, data.parlays, board, limits) : null),
    [data, board, limits],
  );
  const days = useMemo(() => (data ? handleByDay(data.facts) : []), [data]);
  const weeks = useMemo(() => (data ? resultsByWeek(data.facts) : []), [data]);
  const markets = useMemo(() => (data ? byMarket(data.facts) : []), [data]);
  const legs = useMemo(() => parlayLegs(data?.parlays ?? null), [data]);
  const sharp = useMemo(() => (data ? sharpness(data.picks, board) : []), [data, board]);

  if (error) return <p className="text-sm font-semibold text-bad">{error}</p>;
  if (!data || !scenario) return <p className="text-sm text-muted">Loading the book…</p>;

  const counted = data.facts.filter((f) => !f.voided);
  const decided = counted.filter((f) => f.net !== null && f.result !== 'open' && f.result !== 'void');
  const kept = decided.reduce((sum, f) => sum - (f.net ?? 0), 0);
  const settledStake = decided.reduce((sum, f) => sum + f.stake, 0);
  const bettors = new Set(counted.map((f) => f.team_id)).size;
  const parlayRisk = Math.max(0, data.parlays.returns - data.parlays.stake);
  const openBets = data.picks.reduce((sum, p) => sum + p.bets, 0) + data.parlays.bets;

  const selected = pools.find((p) => p.key === picked) ?? pools[0] ?? null;

  return (
    <div className="space-y-3" data-bookmaker>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted">
          Updated {new Date(data.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })}
        </p>
        <button type="button" onClick={() => void load()} className="min-h-9 rounded-full border border-line px-3 text-xs font-bold text-muted">
          Refresh
        </button>
      </div>

      <dl className="grid grid-cols-2 gap-2">
        <Tile id="handle" label="Open bets" value={money(scenario.handle)} note={`${openBets} ${openBets === 1 ? 'bet' : 'bets'} still to settle`} />
        <Tile
          id="expected"
          label="Expected result"
          value={signed(scenario.expected)}
          note="Average over simulated outcomes"
          tone={scenario.expected < 0 ? 'bad' : 'in'}
        />
        <Tile id="ceiling" label="Worst case" value={signed(scenario.ceiling)} note="Every pool goes wrong at once" tone={scenario.ceiling < 0 ? 'bad' : undefined} />
        <Tile id="chance-loss" label="Chance the book loses" value={percent(scenario.chanceLoss)} note={`Of ${scenario.draws.toLocaleString('en-US')} simulated outcomes`} />
        <Tile
          id="kept"
          label="Kept so far"
          value={signed(kept)}
          note={settledStake ? `${percent(kept / settledStake, 1)} of ${money(settledStake)} settled` : 'Nothing settled yet'}
          tone={kept < 0 ? 'bad' : kept > 0 ? 'in' : undefined}
        />
        <Tile id="bettors" label="People betting" value={String(bettors)} note={`${counted.length} bets in all`} />
      </dl>

      <ChartCard
        id="scenario"
        title="How the book could finish"
        hint={
          <>
            Open bets played forward with the chances in today’s prices, edge taken out. The dashed line is the average. Pools
            are treated as independent.
          </>
        }
      >
        {scenario.handle > 0 ? (
          <>
            <Histogram bins={scenario.bins} draws={scenario.draws} expected={scenario.expected} />
            <dl className="mt-1 grid grid-cols-3 gap-2 text-center text-xs">
              <div>
                <dt className="text-muted">Bad day (1 in 20)</dt>
                <dd className="font-bold tabular-nums">{signed(scenario.p05)}</dd>
              </div>
              <div>
                <dt className="text-muted">Typical</dt>
                <dd className="font-bold tabular-nums">{signed(scenario.p50)}</dd>
              </div>
              <div>
                <dt className="text-muted">Good day (1 in 20)</dt>
                <dd className="font-bold tabular-nums">{signed(scenario.p95)}</dd>
              </div>
            </dl>
            <DataTable
              caption="Simulated results for the book"
              head={['Result', 'Share of outcomes']}
              rows={scenario.bins.map((b) => [`${signed(b.from)} to ${signed(b.to)}`, percent(b.count / scenario.draws, 1)])}
            />
          </>
        ) : (
          <p className="text-sm text-muted">No open bets.</p>
        )}
      </ChartCard>

      <ChartCard
        id="pools"
        title="Liability by pool"
        hint={
          <>
            The most the book could lose in each pool of money, against its limit. Marks show where the price starts to shorten (
            {percent(limits.shortenFrom)}) and where the line goes down ({percent(limits.dangerAt)}). Tap a pool for the detail.
          </>
        }
      >
        {pools.length ? (
          <>
            <ul>
              {pools.slice(0, 12).map((pool) => {
                const t = poolTitle(pool, games, name);
                const down = boardLinesOf(pool, board).some((l) => l.suspended);
                return (
                  <li key={pool.key} className="border-t border-line first:border-0">
                    <button
                      type="button"
                      onClick={() => setPicked(pool.key)}
                      aria-pressed={selected?.key === pool.key}
                      data-pool={pool.key}
                      className={`block min-h-11 w-full rounded-lg px-1 py-2 text-left ${selected?.key === pool.key ? 'bg-raised' : ''}`}
                    >
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="min-w-0 truncate text-sm font-bold">{t.title}</span>
                        <span className="shrink-0 text-xs tabular-nums text-muted">
                          {money(pool.liability)} of {money(pool.cap)}
                        </span>
                      </span>
                      <span className="mb-1 flex items-baseline justify-between gap-2 text-xs text-muted">
                        <span className="min-w-0 truncate">{t.detail}</span>
                        <span className={`shrink-0 font-bold ${down || pool.status === 'danger' ? 'text-bad' : pool.status === 'shortening' ? 'text-bye' : ''}`}>
                          {down ? 'Down' : pool.status === 'shortening' ? 'Shortening' : percent(pool.used)}
                        </span>
                      </span>
                      <LimitBar used={pool.used} shortenFrom={limits.shortenFrom} dangerAt={limits.dangerAt} />
                    </button>
                  </li>
                );
              })}
            </ul>
            {pools.length > 12 && <p className="mt-1 text-xs text-muted">Showing the 12 closest to their limit of {pools.length}.</p>}
            <DataTable
              caption="Liability by pool"
              head={['Pool', 'In', 'Could lose', 'Limit']}
              rows={pools.map((p) => [poolTitle(p, games, name).title, money(p.handle), money(p.liability), money(p.cap)])}
            />
          </>
        ) : (
          <p className="text-sm text-muted">No open single bets.</p>
        )}
      </ChartCard>

      {selected && (
        <PoolDetail
          pool={selected}
          board={board}
          log={data.log}
          boardPostedAt={state.board?.postedAt ?? null}
          held={state.settings.risk?.hold ?? []}
          games={games}
          name={name}
          who={who}
          act={act}
          onChanged={load}
        />
      )}

      <ChartCard
        id="handle-days"
        title="Money taken each day"
        hint="Stakes by the day they were placed (Eastern), cancelled bets left out."
      >
        {days.length ? (
          <>
            <div className="mb-1">
              <Legend items={BET_CLASSES.map((c, i) => ({ label: CLASS_TITLES[c], color: SERIES[i] }))} />
            </div>
            <StackedColumns
              names={BET_CLASSES.map((c) => CLASS_TITLES[c])}
              columns={days.map((d) => ({
                label: d.day.slice(5).replace('-', '/'),
                values: BET_CLASSES.map((c) => d[c]),
              }))}
            />
            <DataTable
              caption="Money taken each day"
              head={['Day', ...BET_CLASSES.map((c) => CLASS_TITLES[c]), 'Total']}
              rows={days.map((d) => [d.day, ...BET_CLASSES.map((c) => money(d[c])), money(d.total)])}
            />
          </>
        ) : (
          <p className="text-sm text-muted">No bets yet.</p>
        )}
      </ChartCard>

      <ChartCard
        id="results"
        title="How the book has done"
        hint="What the book kept on bets that are decided, by week. A bet sold back early counts at its sale price."
      >
        {weeks.length ? (
          <>
            <ResultBars
              columns={weeks.map((w) => ({
                label: `Wk ${w.week}`,
                value: w.profit,
                lines: [
                  `${w.bets} ${w.bets === 1 ? 'bet' : 'bets'}, ${money(w.settled)} in`,
                  ...BET_CLASSES.filter((c) => w.byClass[c] !== 0).map((c) => `${CLASS_TITLES[c]} ${signed(w.byClass[c])}`),
                ],
              }))}
            />
            <DataTable
              caption="The book's result by week"
              head={['Week', 'Bets', 'In', 'Kept']}
              rows={weeks.map((w) => [`Week ${w.week}`, String(w.bets), money(w.settled), signed(w.profit)])}
            />
          </>
        ) : (
          <p className="text-sm text-muted">Nothing has settled yet.</p>
        )}
        {markets.length > 0 && (
          <div className="mt-3 border-t border-line pt-2" data-markets>
            <h4 className="text-sm font-bold">By market</h4>
            <table className="mt-1 w-full text-xs tabular-nums">
              <thead>
                <tr className="text-muted">
                  <th scope="col" className="py-1 text-left font-semibold">Market</th>
                  <th scope="col" className="py-1 text-right font-semibold">Bets</th>
                  <th scope="col" className="py-1 text-right font-semibold">Taken</th>
                  <th scope="col" className="py-1 text-right font-semibold">Kept</th>
                </tr>
              </thead>
              <tbody>
                {markets.map((m) => (
                  <tr key={m.market} className="border-t border-line">
                    <td className="py-1 text-left">{m.market === 'parlay' ? 'Parlays' : MARKET_TITLES[m.market]}</td>
                    <td className="py-1 text-right">{m.bets}</td>
                    <td className="py-1 text-right">{money(m.handle)}</td>
                    <td className={`py-1 text-right font-bold ${m.profit < 0 ? 'text-bad' : ''}`}>{m.settled ? signed(m.profit) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </ChartCard>

      <ChartCard
        id="parlays"
        title="Parlays"
        hint="Every open parlay hitting at once would cost this much. The limit is what the book will carry."
      >
        {data.parlays.bets ? (
          <>
            <p className="flex items-baseline justify-between text-sm">
              <span className="font-bold tabular-nums">{money(parlayRisk)} if they all hit</span>
              <span className="text-xs text-muted">limit {money(limits.maxParlayLiability)}</span>
            </p>
            <LimitBar used={parlayRisk / limits.maxParlayLiability} shortenFrom={limits.shortenFrom} dangerAt={limits.dangerAt} />
            <p className="mt-1 text-xs text-muted">
              {data.parlays.bets} open {data.parlays.bets === 1 ? 'parlay' : 'parlays'}, {money(data.parlays.stake)} in
            </p>
            {legs.length > 0 && (
              <>
                <h4 className="mt-3 text-sm font-bold">Legs people are leaning on</h4>
                <ul data-parlay-legs>
                  {legs.slice(0, 8).map((leg) => {
                    const text = describeBet({ market: leg.market, gameId: leg.gameId, pick: leg.pick, line: leg.line }, state.board?.week ?? 0, games, name);
                    return (
                      <li key={leg.key} className="flex items-baseline justify-between gap-2 border-t border-line py-1.5 text-sm">
                        <span className="min-w-0 truncate font-semibold">{text.title}</span>
                        <span className="shrink-0 text-xs tabular-nums text-muted">
                          {leg.parlays} {leg.parlays === 1 ? 'parlay' : 'parlays'} · {money(leg.stake)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </>
        ) : (
          <p className="text-sm text-muted">No open parlays.</p>
        )}
      </ChartCard>

      <RiskStatus board={board} limits={limits} games={games} name={name} held={state.settings.risk?.hold ?? []} />

      {sharp.length > 0 && (
        <ChartCard
          id="sharp"
          title="Who’s beating the market"
          hint="How much better today’s price is than the one each person took, in points of chance. Plus means they got ahead of a move. Few bets make this noisy."
        >
          <ul data-sharp>
            {sharp.map((r) => (
              <li key={r.teamId} className="flex items-center justify-between gap-3 border-t border-line py-1.5 text-sm first:border-0">
                <span className="min-w-0 truncate font-semibold">{who(r.teamId)}</span>
                <span className="shrink-0 text-xs tabular-nums text-muted">
                  {r.bets} {r.bets === 1 ? 'bet' : 'bets'} · {money(r.stake)}
                </span>
                <span className={`w-14 shrink-0 text-right font-bold tabular-nums ${r.clv > 0.05 ? 'text-in' : r.clv < -0.05 ? 'text-bad' : ''}`}>
                  {r.clv > 0 ? '+' : ''}
                  {r.clv.toFixed(1)}
                </span>
              </li>
            ))}
          </ul>
        </ChartCard>
      )}
    </div>
  );
}

const boardLinesOf = (pool: Pool, board: readonly BoardLine[]): BoardLine[] =>
  board.filter((l) => poolKey(l.market, l.gameId, l.pick, l.line) === pool.key);

function poolTitle(pool: Pool, games: readonly Game[], name: (id: string) => string): { title: string; detail: string } {
  const m = pool.market;
  if (m === 'moneyline' || m === 'spread' || m === 'total' || (GAME_EXTRA_MARKETS as readonly string[]).includes(m)) {
    const game = games.find((g) => g.id === pool.gameId);
    return {
      title: `${MARKET_TITLES[m]}: ${game ? `${name(game.teamAId)} vs ${name(game.teamBId)}` : (pool.gameId ?? '')}`,
      detail: `Week ${pool.week} · ${pool.handle ? money(pool.handle) : '$0'} in`,
    };
  }
  if (m === 'playoffs' || m === 'bye' || m === 'final') {
    const names = pool.worstPick.split('|').map((id) => name(id)).join(' vs ');
    return { title: `${MARKET_TITLES[m]}: ${names}`, detail: `${money(pool.handle)} in` };
  }
  return { title: MARKET_TITLES[m], detail: `${pool.picks.length} ${pool.picks.length === 1 ? 'pick' : 'picks'} · ${money(pool.handle)} in` };
}

function PoolDetail({
  pool,
  board,
  log,
  boardPostedAt,
  held,
  games,
  name,
  who,
  act,
  onChanged,
}: {
  pool: Pool;
  board: readonly BoardLine[];
  log: readonly OddsLogRow[];
  boardPostedAt: string | null;
  held: readonly string[];
  games: readonly Game[];
  name: (id: string) => string;
  who: (id: string) => string;
  act: Act;
  onChanged: () => Promise<void>;
}) {
  const [error, setError] = useState('');
  const lines = boardLinesOf(pool, board);
  const keys = lines.map((l) => l.key);
  const manual = keys.some((k) => held.includes(k));
  const down = lines.some((l) => l.suspended);
  const text = poolTitle(pool, games, name);

  const toggleHold = async () => {
    const next = manual ? held.filter((k) => !keys.includes(k)) : [...new Set([...held, ...keys])];
    const reply = await act('riskset', { hold: next });
    setError(reply.error ?? '');
    await onChanged();
  };

  // Price of each line over time: where it was posted, then every move since.
  const to = Date.now();
  const from = boardPostedAt ? new Date(boardPostedAt).getTime() : to - 86_400_000;
  const series = lines
    .map((l) => {
      const moves = log
        .filter((r) => r.key === l.key && new Date(r.at).getTime() >= from)
        .map((r) => ({ t: new Date(r.at).getTime(), v: r.decimal }))
        .sort((a, b) => a.t - b.t);
      const start = { t: from, v: decimalOdds(l.open ?? l.price) };
      return { label: describeBet({ market: l.market, gameId: l.gameId, pick: l.pick, line: l.line }, 0, games, name).title, points: [start, ...moves] };
    })
    .filter((s) => s.points.length > 0)
    .slice(0, 4);
  const moved = series.some((s) => s.points.length > 1);

  return (
    <ChartCard
      id="pool-detail"
      title={text.title}
      hint={`${text.detail} · limit ${money(pool.cap)}`}
    >
      <div className="flex flex-wrap items-center gap-2 text-xs" data-risk={pool.key}>
        {down && <span className="font-bold text-bad">{manual ? 'Held by you' : 'Down automatically'}</span>}
        {keys.length > 0 && (
          <button
            type="button"
            data-hold={pool.key}
            onClick={() => void toggleHold()}
            className="min-h-9 rounded-full border border-line px-3 font-bold text-muted"
          >
            {manual ? 'Put back up' : 'Take down'}
          </button>
        )}
        {error && <span className="font-semibold text-bad">{error}</span>}
      </div>

      <table className="mt-2 w-full text-xs tabular-nums" data-pool-picks>
        <thead>
          <tr className="text-muted">
            <th scope="col" className="py-1 pr-2 text-left font-semibold">Pick</th>
            <th scope="col" className="py-1 text-right font-semibold">In</th>
            <th scope="col" className="py-1 text-right font-semibold">Pays if it wins</th>
            <th scope="col" className="py-1 text-right font-semibold">Book result</th>
          </tr>
        </thead>
        <tbody>
          {pool.picks.map((p) => {
            const t = describeBet(p, pool.week, games, name);
            return (
              <tr key={`${p.pick}-${p.line}`} className="border-t border-line align-top">
                <td className="py-1.5 pr-2 text-left">
                  <span className="block font-semibold text-ink">{t.title}</span>
                  <span className="block text-muted">
                    {[...new Set(p.who.map((w) => who(w.teamId)))].join(', ')}
                  </span>
                </td>
                <td className="py-1.5 text-right">{money(p.stake)}</td>
                <td className="py-1.5 text-right">{money(p.returns)}</td>
                <td className={`py-1.5 text-right font-bold ${p.net < 0 ? 'text-bad' : 'text-in'}`}>{signed(p.net)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {series.length > 0 && (
        <div className="mt-3 border-t border-line pt-2" data-price-history>
          <h4 className="text-sm font-bold">Price history</h4>
          <p className="text-xs text-muted">
            Decimal price on each pick since the board went up.{moved ? '' : ' Nothing has moved.'}
          </p>
          {series.length > 1 && (
            <div className="my-1">
              <Legend items={series.map((s, i) => ({ label: s.label, color: SERIES[i] }))} />
            </div>
          )}
          <StepLines series={series} from={from} to={to} format={(v) => v.toFixed(2)} />
          <DataTable
            caption="Price history"
            head={['Pick', 'Posted', 'Now']}
            rows={lines.slice(0, 4).map((l) => [
              describeBet({ market: l.market, gameId: l.gameId, pick: l.pick, line: l.line }, 0, games, name).title,
              formatPrice(l.open ?? l.price),
              formatPrice(l.price),
            ])}
          />
        </div>
      )}
    </ChartCard>
  );
}

/** Every line that is down, shortened or running out of room, and why. */
function RiskStatus({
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
