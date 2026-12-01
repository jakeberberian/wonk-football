'use client';

import { useMemo, useState } from 'react';
import { useBook } from '../hooks/useBook';
import { blockedReason, buildBoard, type BoardLine } from '../lib/book';
import type { GameModel, SimulationResult, TeamRecord } from '../lib/simulator';
import type { Game, TeamInfo } from '../lib/types';
import { CommissionerTools, Wallet } from './book/Account';
import { BetSlip } from './book/BetSlip';
import { FuturesBoard, GameLinesBoard, PropsBoard } from './book/Markets';
import { easternTime, type Counter } from './book/parts';
import { Leaders, MyBets } from './book/Records';
import { Heading, Section, Segmented, type TeamLookup } from './ui';

type View = 'games' | 'props' | 'futures' | 'mine' | 'leaders';

/** Used only for the read-only preview when betting isn't set up. */
const PREVIEW_SETTINGS = { commissioner: '', bankroll: 1000, maxStake: 250, maxPropStake: 100 };

export function Sportsbook({
  games,
  models,
  sim,
  records,
  teams,
  teamList,
  myTeamId,
  onToast,
}: {
  /** Every game of the season, finals included. */
  games: readonly Game[];
  /** Model view of the games that haven't been played. */
  models: Record<string, GameModel>;
  /** The simulation with no picks. */
  sim: SimulationResult | null;
  records: Record<string, TeamRecord>;
  teams: TeamLookup;
  teamList: readonly TeamInfo[];
  myTeamId: string | null;
  onToast: (message: string) => void;
}) {
  const { state, status, act, signOut } = useBook();
  const [view, setView] = useState<View>('games');
  const [slip, setSlip] = useState<{ key: string; boardId: number; price: number } | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  // The week this page would price, from its own copy of the scores.
  const localWeek = useMemo(() => {
    const waiting = games.filter((g) => g.status !== 'final').map((g) => g.week);
    return waiting.length ? Math.min(...waiting) : null;
  }, [games]);
  const localBoard = useMemo(
    () => (sim && localWeek !== null ? buildBoard(localWeek, games, models, sim) : null),
    [sim, localWeek, games, models],
  );

  const preview = status === 'unavailable';
  const posted = state?.board && !state.board.stale ? state.board : null;
  const closed = posted !== null && !posted.open;
  const lines: BoardLine[] | null = posted ? posted.lines : preview ? localBoard : null;
  const week = posted ? posted.week : preview ? localWeek : (state?.nextWeek ?? null);
  const settings = state?.settings ?? PREVIEW_SETTINGS;
  const me = state?.me?.teamId ?? null;
  const weekGames = useMemo(() => games.filter((g) => g.week === week), [games, week]);

  const counter: Counter = {
    open: posted !== null && posted.open,
    selected: slip?.key ?? null,
    blocked: (line) => (me && week !== null ? blockedReason(line, me, week, games) : null),
    pick: (line) =>
      setSlip((current) =>
        current?.key === line.key || !posted ? null : { key: line.key, boardId: posted.id, price: line.price },
      ),
  };
  const slipLine = slip && posted?.open ? posted.lines.find((l) => l.key === slip.key) : undefined;

  const post = async () => {
    if (!localBoard || localWeek === null) return { error: 'Prices aren’t ready yet.' };
    const finals = games.filter((g) => g.status === 'final');
    const points = finals.reduce((sum, g) => sum + g.scoreA + g.scoreB, 0);
    return act('post', {
      week: localWeek,
      finals: finals.length,
      points: Math.round(points * 100) / 100,
      lines: localBoard,
    });
  };

  const board = () => {
    if (!lines || week === null) {
      if (status === 'loading' || (preview && !localBoard)) {
        return <p className="text-sm text-muted">Opening the sportsbook…</p>;
      }
      if (status === 'error' && !state) return null;
      return (
        <p className="rounded-xl bg-card p-4 text-sm">
          {state?.nextWeek ? `Week ${state.nextWeek} lines aren’t up yet.` : 'No lines are up right now.'} Check back
          once the latest final scores are in.
        </p>
      );
    }
    if (view === 'games') {
      return (
        <GameLinesBoard
          lines={lines}
          games={weekGames}
          teams={teams}
          records={records}
          myTeamId={me ?? myTeamId}
          counter={counter}
        />
      );
    }
    if (view === 'props') {
      return <PropsBoard lines={lines} week={week} teams={teams} counter={counter} cap={settings.maxPropStake} />;
    }
    return (
      <FuturesBoard
        lines={lines}
        teams={teams}
        counter={counter}
        caps={{ core: settings.maxStake, prop: settings.maxPropStake }}
      />
    );
  };

  return (
    <div className={`mx-auto max-w-2xl space-y-4 ${slipLine ? 'pb-64' : ''}`}>
      <Section>
        <Heading title="Wonk Sportsbook" hint="Play money only. Your picks on other pages don’t move these prices." />
        {state && (
          <Wallet
            state={state}
            teams={teams}
            teamList={teamList}
            act={act}
            signOut={() => {
              setSlip(null);
              setSigningIn(false);
              void signOut();
            }}
            open={signingIn}
            onToggle={() => setSigningIn(!signingIn)}
          />
        )}
      </Section>

      {state?.me?.commissioner && (
        <CommissionerTools state={state} teams={teams} act={act} onPost={post} canPrice={localBoard !== null} />
      )}

      {status === 'error' && (
        <p role="alert" className="rounded-xl bg-bad-soft px-3 py-2 text-sm text-bad">
          Can’t reach the sportsbook right now. It will try again shortly.
        </p>
      )}
      {preview && (
        <p role="note" className="rounded-xl bg-bye-soft px-3 py-2 text-sm text-bye">
          Betting isn’t set up here. These prices are a preview.
        </p>
      )}
      {posted && (
        <p className="flex items-center gap-2 text-sm" data-book-status={posted.open ? 'open' : 'closed'}>
          <span aria-hidden className={`size-2.5 shrink-0 rounded-full ${posted.open ? 'bg-in' : 'bg-bad'}`} />
          <span>
            {closed ? (
              <>
                <strong className="text-bad">Betting is closed</strong> for Week {posted.week}. New lines go up after the
                final scores.
              </>
            ) : (
              <>
                <strong className="text-in">Week {posted.week} is open.</strong> Closes {easternTime(posted.closesAt)}.
              </>
            )}
          </span>
        </p>
      )}

      <Segmented
        label="Sportsbook sections"
        value={view}
        onChange={setView}
        compact
        options={[
          { value: 'games', label: 'Games' },
          { value: 'props', label: 'Props' },
          { value: 'futures', label: 'Futures' },
          { value: 'mine', label: 'My Bets' },
          { value: 'leaders', label: 'Leaders' },
        ]}
      />

      {(view === 'games' || view === 'props' || view === 'futures') && board()}
      {view === 'mine' &&
        (state ? <MyBets state={state} games={games} teams={teams} /> : <p className="text-sm">No bets to show.</p>)}
      {view === 'leaders' &&
        (state ? <Leaders state={state} games={games} teams={teams} /> : <p className="text-sm">No standings to show.</p>)}

      <details className="border-t border-line pt-2">
        <summary className="min-h-10 py-2 text-sm font-semibold text-muted">House rules</summary>
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
          <li>
            Everyone starts with ${settings.bankroll.toLocaleString('en-US')} Wonk Bucks. No real money.
          </li>
          <li>
            Limit of ${settings.maxStake} on each game or champion pick, and ${settings.maxPropStake} on each prop or
            other future or special.
          </li>
          <li>Single bets only. A bet keeps the price it was placed at and can’t be cancelled.</li>
          <li>Betting closes at the week’s first NFL kickoff, or sooner if a score changes.</li>
          <li>No betting against your own team, including the under in your game.</li>
          <li>No futures that back the team you’re playing that week.</li>
          <li>Other people see your bets after that week closes.</li>
          <li>Bets settle when final scores are entered. A tie on a game bet is refunded.</li>
          <li>Highest and lowest scorer count teams with a matchup that week. Teams tied for it all win.</li>
          <li>The commissioner can cancel an obvious pricing mistake and refund it.</li>
          <li>Most Wonk Bucks after Week 17 picks their Week 1 opponent next season.</li>
        </ul>
      </details>
      <details className="border-t border-line pt-2">
        <summary className="min-h-10 py-2 text-sm font-semibold text-muted">How the odds work</summary>
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
          <li>Only real scores from this season are used. No Yahoo projections.</li>
          <li>Each team’s strength is its scoring average, pulled partway toward the league average.</li>
          <li>Tested on Weeks 4–12: favorites won 37 of 54 games. The model expected about 35.</li>
          <li>It can’t see injuries, byes, trades or lineup changes.</li>
          <li>Spreads and totals are −120 on both sides, and moneylines carry the same edge. Props and futures carry a much bigger one.</li>
          <li>An even yes-or-no prop is −165 on each side.</li>
          <li>Props, specials and most futures are harder to price: bigger edge, lower limit.</li>
          <li>Record-score props lean on how often big scores have really happened.</li>
          <li>The longest champion price is +4,900. Other props stop at about +1,900.</li>
        </ul>
      </details>

      {slip && slipLine && state && posted && (
        <BetSlip
          key={slipLine.key}
          line={slipLine}
          seenPrice={slip.price}
          week={posted.week}
          games={games}
          teams={teams}
          teamList={teamList}
          state={state}
          blocked={counter.blocked(slipLine)}
          act={act}
          onClose={() => setSlip(null)}
          onPlaced={() => {
            setSlip(null);
            onToast('Bet placed. It’s in My Bets.');
          }}
        />
      )}
    </div>
  );
}
