'use client';

import { Fragment, useState } from 'react';
import {
  formatLine,
  gameImplied,
  gameLines,
  MAX_IMPLIED,
  outrightImplied,
  priceText,
} from '../lib/odds';
import type { ClinchInfo, GameModel, SimulationResult } from '../lib/simulator';
import type { Game } from '../lib/types';
import { Heading, Section, Segmented, Versus, type TeamLookup } from './ui';

type View = 'games' | 'champion';

function Price({ label, price }: { label?: string; price: string }) {
  return (
    <span className="flex min-h-12 flex-col items-center justify-center rounded-lg bg-raised px-1 leading-tight">
      {label && <span className="text-xs text-muted">{label}</span>}
      <span className="text-sm font-bold tabular-nums text-accent">{price}</span>
    </span>
  );
}

/** A price that isn’t being offered. */
function NoPrice({ label }: { label: string }) {
  return (
    <span className="flex min-h-12 items-center justify-center rounded-lg border border-line px-1 text-xs text-muted">
      {label}
    </span>
  );
}

function GameBoard({
  games,
  models,
  teams,
  myTeamId,
}: {
  games: readonly Game[];
  models: Record<string, GameModel>;
  teams: TeamLookup;
  myTeamId: string | null;
}) {
  const weeks = [...new Set(games.filter((g) => g.status !== 'final').map((g) => g.week))];
  const [chosen, setChosen] = useState<string | null>(null);
  if (!weeks.length) {
    return (
      <p className="text-sm">No games are open for lines right now.</p>
    );
  }
  const week = chosen !== null && weeks.includes(Number(chosen)) ? Number(chosen) : weeks[0];
  const columns = 'grid grid-cols-[minmax(0,1fr)_4.25rem_4.25rem_4.25rem] items-center gap-1.5';

  return (
    <div className="space-y-3">
      {weeks.length > 1 && (
        <Segmented
          label="Week"
          value={String(week)}
          onChange={setChosen}
          options={weeks.map((w) => ({ value: String(w), label: `Week ${w}` }))}
        />
      )}
      <div className={`${columns} px-3 pt-1 text-center text-xs text-muted`}>
        <span />
        <span>Spread</span>
        <span>Total</span>
        <span>Money</span>
      </div>
      {games
        .filter((g) => g.week === week && g.status !== 'final')
        .sort((x, y) => Number(has(y, myTeamId)) - Number(has(x, myTeamId)))
        .map((game) => {
          const lines = gameLines(models[game.id]);
          // A lopsided winner market is too risky to offer. Spread and total stay up.
          const lopsided = [lines.moneyline.a, lines.moneyline.b].some((p) => gameImplied(p) > MAX_IMPLIED);
          // Once a game starts, bettors can know more than the last score update.
          const closed = game.status === 'live';
          const price = (label: string | undefined, p: number) =>
            closed ? <NoPrice label="Closed" /> : <Price label={label} price={priceText(gameImplied(p))} />;
          const rows = [
            {
              id: game.teamAId,
              spread: lines.spread.a,
              cover: lines.spread.coverA,
              totalLabel: `O ${lines.total.line}`,
              totalProb: lines.total.over,
              win: lines.moneyline.a,
              expected: lines.expected.a,
            },
            {
              id: game.teamBId,
              spread: lines.spread.b,
              cover: 1 - lines.spread.coverA,
              totalLabel: `U ${lines.total.line}`,
              totalProb: 1 - lines.total.over,
              win: lines.moneyline.b,
              expected: lines.expected.b,
            },
          ];
          return (
            <div key={game.id} className="rounded-xl bg-card p-3">
              {rows.map((r, i) => (
                <Fragment key={r.id}>
                {i === 1 && (
                  <div className="my-1.5 flex items-center gap-2">
                    <Versus />
                    <span className="h-px flex-1 bg-faint/40" />
                    {game.status === 'live' && <span className="text-xs font-bold text-bye">Live</span>}
                  </div>
                )}
                <div className={columns} data-line={r.id}>
                  <span className="min-w-0">
                    <span className="line-clamp-2 text-sm font-bold leading-tight">{teams[r.id].name}</span>
                    <span className="text-xs text-muted">Model: {r.expected.toFixed(1)}</span>
                  </span>
                  {price(formatLine(r.spread), r.cover)}
                  {price(r.totalLabel, r.totalProb)}
                  {lopsided && !closed ? <NoPrice label="Off" /> : price(undefined, r.win)}
                </div>
                </Fragment>
              ))}
            </div>
          );
        })}
    </div>
  );
}

const has = (g: Game, id: string | null) => g.teamAId === id || g.teamBId === id;

function Champion({
  sim,
  clinch,
  teams,
  myTeamId,
}: {
  sim: SimulationResult;
  clinch: Record<string, ClinchInfo>;
  teams: TeamLookup;
  myTeamId: string | null;
}) {
  const rows = Object.keys(sim.teams)
    .map((id) => ({ id, p: sim.teams[id].champion, out: clinch[id].eliminated }))
    .sort((x, y) => Number(x.out) - Number(y.out) || y.p - x.p);

  return (
    <Section>
      <Heading title="To win the league" />
      <ul>
        {rows.map((r) => {
          const implied = outrightImplied(r.p);
          return (
            <li
              key={r.id}
              data-future={r.id}
              className={`grid grid-cols-[minmax(0,1fr)_5.5rem] items-center gap-2 border-t border-line py-1.5 ${
                r.id === myTeamId ? 'bg-accent-soft' : ''
              }`}
            >
              <span className="pl-2 text-sm font-semibold leading-tight">{teams[r.id].name}</span>
              {r.out ? (
                <NoPrice label="Eliminated" />
              ) : implied > MAX_IMPLIED ? (
                <NoPrice label="Off" />
              ) : (
                <Price price={priceText(implied)} />
              )}
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

export function OddsBoard({
  games,
  models,
  sim,
  clinch,
  teams,
  myTeamId,
}: {
  games: readonly Game[];
  models: Record<string, GameModel>;
  sim: SimulationResult | null;
  clinch: Record<string, ClinchInfo>;
  teams: TeamLookup;
  myTeamId: string | null;
}) {
  const [view, setView] = useState<View>('games');

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Section>
        <Heading
          title="Wonk Sportsbook"
          hint="Just for fun. No bets are taken. Prices include a house edge, and your picks don’t move them."
        />
        <Segmented
          label="Market type"
          value={view}
          onChange={setView}
          options={[
            { value: 'games', label: 'Games' },
            { value: 'champion', label: 'Champion' },
          ]}
        />
      </Section>
      {view === 'games' && <GameBoard games={games} models={models} teams={teams} myTeamId={myTeamId} />}
      {view === 'champion' &&
        (sim ? (
          <Champion sim={sim} clinch={clinch} teams={teams} myTeamId={myTeamId} />
        ) : (
          <p className="text-sm text-muted">Pricing the board…</p>
        ))}
      <details className="border-t border-line pt-2">
        <summary className="min-h-10 py-2 text-sm font-semibold text-muted">How the odds work</summary>
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
          <li>Only real scores from this season are used. No Yahoo projections.</li>
          <li>Each team’s strength is its scoring average, pulled partway toward the league average.</li>
          <li>Tested on Weeks 4–12: favorites won 37 of 54 games. The model expected about 35.</li>
          <li>It can’t see injuries, byes, trades or lineup changes, so the house edge is large.</li>
          <li>An even line is −130 on both sides. The longest price is +10,000.</li>
          <li>Prices close once a game starts.</li>
        </ul>
      </details>
    </div>
  );
}
