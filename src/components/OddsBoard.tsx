'use client';

import { Fragment, useState, type ReactNode } from 'react';
import { CLOSE_MARGIN } from '../lib/markets';
import { PAYOUTS, PUNISHMENT } from '../lib/rules';
import { formatLine, gameLines, priceText, GAME_OVERROUND, OUTRIGHT_OVERROUND } from '../lib/odds';
import type { ClinchInfo, GameModel, SimulationResult, TeamOdds } from '../lib/simulator';
import type { Game } from '../lib/types';
import { Heading, Section, Segmented, Versus, type TeamLookup } from './ui';

type View = 'games' | 'futures' | 'props';

function Price({ label, price }: { label?: string; price: string }) {
  return (
    <span className="flex min-h-12 flex-col items-center justify-center rounded-lg bg-raised px-1 leading-tight">
      {label && <span className="text-xs text-muted">{label}</span>}
      <span className="text-sm font-bold tabular-nums text-accent">{price}</span>
    </span>
  );
}

function GameBoard({
  games,
  models,
  teams,
  hold,
  myTeamId,
}: {
  games: readonly Game[];
  models: Record<string, GameModel>;
  teams: TeamLookup;
  hold: boolean;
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
  const price = (p: number) => priceText(p, hold, GAME_OVERROUND);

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
                  <Price label={formatLine(r.spread)} price={price(r.cover)} />
                  <Price label={r.totalLabel} price={price(r.totalProb)} />
                  <Price price={price(r.win)} />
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

interface FutureMarket {
  key: string;
  label: string;
  title: string;
  /** Offer both sides. Otherwise only "to happen" is priced. */
  yesNo: boolean;
  probability: (odds: TeamOdds, sim: SimulationResult, teamId: string) => number;
  /** Mathematically settled, so it comes off the board. */
  settled: (c: ClinchInfo) => 'yes' | 'no' | null;
}

const decided = (yes: boolean, no: boolean) => (yes ? 'yes' : no ? 'no' : null);

const FUTURES: FutureMarket[] = [
  {
    key: 'champion',
    label: 'Champion',
    title: 'To win the league',
    yesNo: false,
    probability: (o) => o.champion,
    settled: (c) => decided(false, c.eliminated),
  },
  {
    key: 'final',
    label: 'Title game',
    title: 'To reach the championship game',
    yesNo: false,
    probability: (o) => o.places[0] + o.places[1],
    settled: (c) => decided(false, c.eliminated),
  },
  {
    key: 'money',
    label: 'Cash',
    title: `To finish top 3 and win money`,
    yesNo: false,
    probability: (o) => o.places[0] + o.places[1] + o.places[2],
    settled: (c) => decided(false, c.eliminated),
  },
  {
    key: 'playoffs',
    label: 'Playoffs',
    title: 'To make the playoffs',
    yesNo: true,
    probability: (o) => o.playoff,
    settled: (c) => decided(c.playoffClinched, c.eliminated),
  },
  {
    key: 'bye',
    label: 'Bye',
    title: 'To earn a first-round bye',
    yesNo: true,
    probability: (o) => o.bye,
    settled: (c) => decided(c.byeClinched, c.byeEliminated),
  },
  {
    key: 'top',
    label: '#1 seed',
    title: 'To finish as the #1 seed',
    yesNo: false,
    probability: (o) => o.seeds[0],
    settled: (c) => decided(c.worstSeed === 1, c.bestSeed > 1),
  },
  {
    key: 'points',
    label: 'Points leader',
    title: 'Most points after Week 14',
    yesNo: false,
    probability: (_, sim, id) => sim.markets.season.pointsLeader[id],
    settled: () => null,
  },
  {
    key: 'consolation',
    label: 'Consolation',
    title: `To win the consolation bracket ($${PAYOUTS[7]})`,
    yesNo: false,
    probability: (o) => o.consolationWin,
    settled: (c) => decided(false, c.playoffClinched),
  },
  {
    key: 'mile',
    label: 'The mile',
    title: `To finish last and do the ${PUNISHMENT.toLowerCase()}`,
    yesNo: true,
    probability: (o) => o.lastPlace,
    settled: (c) => decided(false, c.playoffClinched),
  },
];

function Futures({
  sim,
  clinch,
  teams,
  hold,
  myTeamId,
}: {
  sim: SimulationResult;
  clinch: Record<string, ClinchInfo>;
  teams: TeamLookup;
  hold: boolean;
  myTeamId: string | null;
}) {
  const [key, setKey] = useState(FUTURES[0].key);
  const market = FUTURES.find((m) => m.key === key)!;
  const overround = market.yesNo ? GAME_OVERROUND : OUTRIGHT_OVERROUND;
  const rows = Object.keys(sim.teams)
    .map((id) => ({
      id,
      p: market.probability(sim.teams[id], sim, id),
      settled: market.settled(clinch[id]),
    }))
    .sort((x, y) => Number(x.settled === 'no') - Number(y.settled === 'no') || y.p - x.p);

  return (
    <Section>
      <div className="mb-5 flex flex-wrap gap-1.5" role="group" aria-label="Market">
        {FUTURES.map((m) => (
          <button
            key={m.key}
            type="button"
            aria-pressed={m.key === key}
            onClick={() => setKey(m.key)}
            className={`min-h-9 rounded-full px-3.5 text-sm font-semibold ${
              m.key === key ? 'bg-accent text-page' : 'bg-card text-muted hover:text-ink'
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>
      <Heading title={market.title} />
      {market.yesNo && (
        <div className="grid grid-cols-[minmax(0,1fr)_5rem_5rem] gap-1.5 pb-1 text-center text-xs text-muted">
          <span />
          <span>Yes</span>
          <span>No</span>
        </div>
      )}
      <ul>
        {rows.map((r) => (
          <li
            key={r.id}
            className={`grid items-center gap-1.5 border-t border-line py-1.5 ${
              market.yesNo ? 'grid-cols-[minmax(0,1fr)_5rem_5rem]' : 'grid-cols-[minmax(0,1fr)_5rem]'
            } ${r.id === myTeamId ? 'bg-accent-soft' : ''}`}
          >
            <span className="pl-1 text-sm font-semibold leading-tight">{teams[r.id].name}</span>
            {r.settled ? (
              <span className={`text-center text-sm text-muted ${market.yesNo ? 'col-span-2' : ''}`}>
                {r.settled === 'yes' ? 'Clinched' : 'Off the board'}
              </span>
            ) : (
              <>
                <Price price={priceText(r.p, hold, overround)} />
                {market.yesNo && <Price price={priceText(1 - r.p, hold, overround)} />}
              </>
            )}
          </li>
        ))}
      </ul>
    </Section>
  );
}

function TwoWay({
  question,
  options,
  hold,
}: {
  question: string;
  options: [[string, number], [string, number]];
  hold: boolean;
}) {
  return (
    <li className="border-t border-line py-3 first:border-t-0">
      <p className="mb-1.5 text-sm font-semibold">{question}</p>
      <div className="grid grid-cols-2 gap-2">
        {options.map(([label, p]) => (
          <Price key={label} label={label} price={priceText(p, hold, GAME_OVERROUND)} />
        ))}
      </div>
    </li>
  );
}

function LongList({
  title,
  rows,
  hold,
}: {
  title: string;
  rows: Array<{ key: string; name: ReactNode; p: number }>;
  hold: boolean;
}) {
  const [all, setAll] = useState(false);
  const sorted = [...rows].sort((x, y) => y.p - x.p);
  return (
    <div className="py-2">
      <h3 className="mb-1 text-sm font-bold">{title}</h3>
      <ul>
        {sorted.slice(0, all ? sorted.length : 4).map((r) => (
          <li key={r.key} className="grid grid-cols-[minmax(0,1fr)_5rem] items-center gap-2 border-t border-line py-1">
            <span className="text-sm leading-tight">{r.name}</span>
            <Price price={priceText(r.p, hold, OUTRIGHT_OVERROUND)} />
          </li>
        ))}
      </ul>
      {sorted.length > 4 && (
        <button type="button" onClick={() => setAll(!all)} className="min-h-9 text-sm font-semibold text-accent">
          {all ? 'Show fewer' : `Show all ${sorted.length}`}
        </button>
      )}
    </div>
  );
}

/** A yes/no that can't go both ways isn't worth listing. */
const isOpen = (p: number) => p > 0 && p < 1;

function Props({
  sim,
  teams,
  hold,
  myTeamId,
}: {
  sim: SimulationResult;
  teams: TeamLookup;
  hold: boolean;
  myTeamId: string | null;
}) {
  const { weeks, season } = sim.markets;
  const specials: Array<[string, number]> = [
    ['The last playoff spot comes down to total points', season.cutOnPoints],
    ['A team with 8 or more wins misses the playoffs', season.eightWinsMisses],
    ['The #1 seed wins the title', season.topSeedWinsTitle],
    ['The 5 or 6 seed wins the title', season.lowSeedWinsTitle],
    ['Neither bye team reaches the championship game', season.noByeTeamInFinal],
  ];
  const mine = myTeamId ? (sim.ownPaths[myTeamId] ?? []) : [];
  const share = (results: string) => (mine.find((p) => p.results === results)?.samples ?? 0) / sim.iterations;

  return (
    <div className="space-y-6">
      {myTeamId && mine.length === 4 && isOpen(share('WW')) && (
        <Section>
          <Heading title={`${teams[myTeamId].name} specials`} />
          <ul>
            <TwoWay question="Wins out" hold={hold} options={[['Yes', share('WW')], ['No', 1 - share('WW')]]} />
            <TwoWay question="Loses out" hold={hold} options={[['Yes', share('LL')], ['No', 1 - share('LL')]]} />
          </ul>
        </Section>
      )}

      <Section className="border-t border-line pt-6">
        <Heading title="Season specials" />
        <ul>
          {specials
            .filter(([, p]) => isOpen(p))
            .map(([question, p]) => (
              <TwoWay key={question} question={question} hold={hold} options={[['Yes', p], ['No', 1 - p]]} />
            ))}
        </ul>
        {season.finals.length > 0 && (
          <LongList
            title="Exact championship matchup (6 most likely)"
            hold={hold}
            rows={season.finals.map((f) => ({
              key: `${f.teamAId}-${f.teamBId}`,
              name: `${teams[f.teamAId].name} vs ${teams[f.teamBId].name}`,
              p: f.p,
            }))}
          />
        )}
      </Section>

      {weeks.map((w) => (
        <Section key={w.week} className="border-t border-line pt-6">
          <Heading title={`Week ${w.week} novelties`} />
          <ul>
            <TwoWay
              question="Best score of the week"
              hold={hold}
              options={[
                [`Over ${w.topScoreLine}`, w.topScoreOver],
                [`Under ${w.topScoreLine}`, 1 - w.topScoreOver],
              ]}
            />
            <TwoWay
              question="Biggest winning margin of the week"
              hold={hold}
              options={[
                [`Over ${w.biggestMarginLine}`, w.biggestMarginOver],
                [`Under ${w.biggestMarginLine}`, 1 - w.biggestMarginOver],
              ]}
            />
            {isOpen(w.closeGame) && (
              <TwoWay
                question={`Any game decided by under ${CLOSE_MARGIN} points`}
                hold={hold}
                options={[['Yes', w.closeGame], ['No', 1 - w.closeGame]]}
              />
            )}
          </ul>
          <LongList
            title="Highest scorer"
            hold={hold}
            rows={Object.entries(w.topScorer).map(([id, p]) => ({ key: id, name: teams[id].name, p }))}
          />
          <LongList
            title="Lowest scorer"
            hold={hold}
            rows={Object.entries(w.lowScorer).map(([id, p]) => ({ key: id, name: teams[id].name, p }))}
          />
        </Section>
      ))}
    </div>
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
  const [hold, setHold] = useState(true);

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Section>
        <Heading title="Wonk Sportsbook" hint="Just for fun. No bets are taken. Your picks don’t move these lines." />
        <Segmented
          label="Market type"
          value={view}
          onChange={setView}
          options={[
            { value: 'games', label: 'Games' },
            { value: 'futures', label: 'Futures' },
            { value: 'props', label: 'Props' },
          ]}
        />
        <label className="mt-3 flex min-h-9 cursor-pointer items-center gap-2 text-sm">
          <input type="checkbox" checked={!hold} onChange={(e) => setHold(!e.target.checked)} className="size-4 accent-accent" />
          Show fair odds (no house edge)
        </label>
      </Section>
      {view === 'games' && (
        <GameBoard games={games} models={models} teams={teams} hold={hold} myTeamId={myTeamId} />
      )}
      {view !== 'games' && !sim && (
        <p className="text-sm text-muted">Pricing the board…</p>
      )}
      {view === 'futures' && sim && (
        <Futures sim={sim} clinch={clinch} teams={teams} hold={hold} myTeamId={myTeamId} />
      )}
      {view === 'props' && sim && <Props sim={sim} teams={teams} hold={hold} myTeamId={myTeamId} />}
      <details className="border-t border-line pt-2">
        <summary className="min-h-10 py-2 text-sm font-semibold text-muted">How the odds work</summary>
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
          <li>Only real scores from this season are used. No Yahoo projections.</li>
          <li>Each team’s strength is its scoring average, pulled partway toward the league average.</li>
          <li>The season, playoffs and consolation bracket are played out 15,000 times.</li>
          <li>Injuries, byes, trades and lineup changes aren’t known to the model.</li>
          <li>While games are live, points scored count in full and the rest of the lineup is still estimated.</li>
        </ul>
      </details>
    </div>
  );
}
