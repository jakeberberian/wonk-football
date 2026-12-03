'use client';

import { useMemo, useState } from 'react';
import type { useBook } from '../hooks/useBook';
import { blockedReason, boardChanges, buildBoard, type BoardLine } from '../lib/book';
import { PARLAY } from '../lib/odds';
import type { GameModel, SimulationResult, TeamRecord } from '../lib/simulator';
import type { Game, TeamInfo } from '../lib/types';
import { needsLines, SignIn, Wallet, type Act } from './book/Account';
import { BetManager } from './book/BetManager';
import { BetSlip } from './book/BetSlip';
import { BoostBanner, FuturesBoard, GameLinesBoard, PropsBoard } from './book/Markets';
import { easternTime, type Counter } from './book/parts';
import { ParlaySlip } from './book/ParlaySlip';
import { Leaders, MyBets } from './book/Records';
import { Heading, Section, Segmented, type TeamLookup } from './ui';

type View = 'games' | 'props' | 'futures' | 'mine' | 'leaders' | 'manager';

/** Used only for the read-only preview when betting isn't set up. */
const PREVIEW_SETTINGS = { commissioner: '', bankroll: 1000, maxStake: 250, maxPropStake: 100, maxParlayStake: 100 };

export function Sportsbook({
  games,
  models,
  sim,
  records,
  teams,
  teamList,
  myTeamId,
  rosterAsOf,
  book,
  guest,
  onGuest,
  onSignedIn,
  onChangeTeam,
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
  /** The day the roster read behind the prices was made, e.g. "2026-12-01". */
  rosterAsOf?: string | null;
  book: ReturnType<typeof useBook>;
  /** Looking at the lines without a team or PIN. */
  guest: boolean;
  onGuest: () => void;
  onSignedIn: (teamId: string) => void;
  onChangeTeam: () => void;
  onToast: (message: string) => void;
}) {
  const { state, status, act, signOut } = book;
  const [chosenView, setView] = useState<View>('games');
  const [slip, setSlip] = useState<{ key: string; boardId: number; price: number; line: number | null } | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [parlaying, setParlaying] = useState(false);
  const [legs, setLegs] = useState<Array<{ key: string; price: number; line: number | null }>>([]);

  // The week this page would price, from its own copy of the scores.
  const localWeek = useMemo(() => {
    const waiting = games.filter((g) => g.status !== 'final').map((g) => g.week);
    return waiting.length ? Math.min(...waiting) : null;
  }, [games]);
  const localBoard = useMemo(
    () => (sim && localWeek !== null ? buildBoard(localWeek, games, models, sim) : null),
    [sim, localWeek, games, models],
  );

  // What a re-post would change against the lines bettors see now.
  const changes = useMemo(() => {
    const up = state?.board;
    if (!up || up.stale || !localBoard || up.week !== localWeek) return null;
    return boardChanges(up.lines, localBoard, up.week, games, (id) => teams[id]?.name ?? id);
  }, [state?.board, localBoard, localWeek, games, teams]);

  const preview = status === 'unavailable';
  const posted = state?.board && !state.board.stale ? state.board : null;
  const closed = posted !== null && !posted.open;
  const lines: BoardLine[] | null = posted ? posted.lines : preview ? localBoard : null;
  const week = posted ? posted.week : preview ? localWeek : (state?.nextWeek ?? null);
  const settings = state?.settings ?? PREVIEW_SETTINGS;
  const me = state?.me?.teamId ?? null;
  const looking = guest && state !== null && !state.me;
  // A guest has no bets to show.
  const banker = state?.me?.commissioner === true;
  const view: View = (looking && chosenView === 'mine') || (chosenView === 'manager' && !banker) ? 'games' : chosenView;
  const weekGames = useMemo(() => games.filter((g) => g.week === week), [games, week]);

  const blocked = (line: BoardLine) => (me && week !== null ? blockedReason(line, me, week, games) : null);
  // Parlays are built from the game lines only.
  const building = parlaying && view === 'games' && posted?.open === true;
  // Legs from this board, with today's prices.
  const parlayLegs = posted?.open
    ? legs.flatMap((leg) => {
        const line = posted.lines.find((l) => l.key === leg.key);
        return line ? [{ line, seenPrice: leg.price, seenLine: leg.line }] : [];
      })
    : [];

  const toggleLeg = (line: BoardLine) => {
    const kept = parlayLegs.map((leg) => ({ key: leg.line.key, price: leg.seenPrice, line: leg.seenLine }));
    if (kept.some((leg) => leg.key === line.key)) {
      setLegs(kept.filter((leg) => leg.key !== line.key));
      return;
    }
    const reason = blocked(line);
    if (reason) {
      onToast(reason);
      return;
    }
    if (line.market !== 'moneyline' && line.market !== 'spread' && line.market !== 'total') {
      onToast('Parlays use the spread, total and moneyline only.');
      return;
    }
    // One leg per matchup, so a second tap in the same game swaps it.
    const others = kept.filter((leg) => posted?.lines.find((l) => l.key === leg.key)?.gameId !== line.gameId);
    if (others.length >= PARLAY.maxLegs) {
      onToast(`Parlays stop at ${PARLAY.maxLegs} legs. Remove one first.`);
      return;
    }
    setLegs([...others, { key: line.key, price: line.price, line: line.line }]);
  };

  const counter: Counter = {
    open: posted !== null && posted.open,
    selected: (key) => (building ? parlayLegs.some((leg) => leg.line.key === key) : slip?.key === key),
    blocked,
    pick: (line) => {
      if (building) toggleLeg(line);
      else {
        setSlip((current) =>
          current?.key === line.key || !posted ? null : { key: line.key, boardId: posted.id, price: line.price, line: line.line },
        );
      }
    },
  };
  /** A guest who wants to place the bet: open the sign in card at the top. */
  const startSignIn = () => {
    setSigningIn(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const slipLine = !building && slip && posted?.open ? posted.lines.find((l) => l.key === slip.key) : undefined;
  const showParlaySlip = building && parlayLegs.length > 0;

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
    const featured =
      !building && view !== 'futures' ? (
        <BoostBanner week={week} settings={settings} bets={state?.me?.bets} />
      ) : null;
    if (view === 'games') {
      return (
        <>
          {featured}
        <GameLinesBoard
          lines={lines}
          games={weekGames}
          teams={teams}
          records={records}
          myTeamId={me ?? myTeamId}
          counter={counter}
          showExtras={!building}
        />
        </>
      );
    }
    if (view === 'props') {
      return (
        <>
          {featured}
          <PropsBoard lines={lines} week={week} teams={teams} counter={counter} cap={settings.maxPropStake} />
        </>
      );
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

  const gateAct: Act = async (action, payload) => {
    const reply = await act(action, payload);
    if (!reply.error && (action === 'claim' || action === 'login') && typeof payload?.teamId === 'string') {
      onSignedIn(payload.teamId);
    }
    return reply;
  };

  // The lines are for people who have signed in with their PIN.
  if (state && !state.me && !guest) {
    return (
      <div className="mx-auto max-w-2xl space-y-4" data-book-gate>
        <Section>
          <Heading title="Wonk Sportsbook" hint="Play money only. Sign in with your PIN, or look as a guest." />
          <div className="rounded-xl bg-card p-3">
            {myTeamId ? (
              <SignIn teams={teamList} claimed={state.claimed} act={gateAct} fixedTeam={myTeamId} onChangeTeam={onChangeTeam} />
            ) : (
              <div className="space-y-3">
                <p className="text-sm">Choose your team first, then enter your PIN.</p>
                <button type="button" onClick={onChangeTeam} className="min-h-11 w-full rounded-lg bg-accent px-4 text-sm font-extrabold text-page">
                  Choose your team
                </button>
              </div>
            )}
          </div>
          <button
            type="button"
            data-guest-enter
            onClick={onGuest}
            className="mt-3 min-h-11 w-full rounded-lg bg-raised px-4 text-sm font-semibold"
          >
            Not in the league? Look as a guest
          </button>
        </Section>
      </div>
    );
  }

  return (
    <div className={`mx-auto max-w-2xl space-y-4 ${showParlaySlip ? 'pb-[26rem]' : slipLine ? 'pb-64' : ''}`}>
      <Section>
        <Heading
          title="Wonk Sportsbook"
          hint="Play money only. Your picks on other pages don’t move these prices."
        />
        {state && (
          <Wallet
            state={state}
            teams={teams}
            teamList={teamList}
            act={looking ? gateAct : act}
            guest={looking}
            signOut={() => {
              setSlip(null);
              setLegs([]);
              setSigningIn(false);
              void signOut();
            }}
            open={signingIn}
            onToggle={() => setSigningIn(!signingIn)}
          />
        )}
      </Section>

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
          ...(looking ? [] : [{ value: 'mine' as const, label: 'My Bets' }]),
          { value: 'leaders', label: 'Leaders' },
          ...(banker
            ? [{ value: 'manager' as const, label: state && needsLines(state) ? 'Book •' : 'Book' }]
            : []),
        ]}
      />

      {view === 'games' && posted?.open && (
        <div className="space-y-2">
          <Segmented
            label="Bet type"
            value={parlaying ? 'parlay' : 'single'}
            onChange={(next) => {
              setSlip(null);
              setParlaying(next === 'parlay');
            }}
            compact
            options={[
              { value: 'single', label: 'Single bets' },
              { value: 'parlay', label: 'Parlay' },
            ]}
          />
          {parlaying && (
            <p className="text-sm text-muted">
              Tap {PARLAY.minLegs} or {PARLAY.maxLegs} prices from different matchups. Every leg has to win.
            </p>
          )}
        </div>
      )}
      {(view === 'games' || view === 'props' || view === 'futures') && board()}
      {view === 'mine' &&
        (state ? <MyBets state={state} games={games} teams={teams} act={act} /> : <p className="text-sm">No bets to show.</p>)}
      {view === 'manager' && state && (
        <BetManager
          state={state}
          games={games}
          teams={teams}
          act={act}
          onPost={post}
          canPrice={localBoard !== null}
          changes={changes}
          rosterAsOf={rosterAsOf ?? null}
        />
      )}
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
          <li>
            Parlays: {PARLAY.minLegs} or {PARLAY.maxLegs} game lines from different matchups in the same week. No props
            or futures. ${settings.maxParlayStake} a week on parlays in total.
          </li>
          <li>If a parlay leg is refunded, the legs left are priced again.</li>
          <li>A bet keeps the price it was placed at and can’t be cancelled.</li>
          {state?.settings.boost?.enabled && (
            <li>
              Weekly boost: once a week, turn on your boost in the bet slip for a bigger win on a bet of $
              {state.settings.boost.maxStake ?? 25} or less. Not on parlays or futures, and a boosted bet can’t be cashed out.
            </li>
          )}
          <li>
            Cash out: before betting closes, an open game or weekly bet can be sold back for its current worth less a 20%
            fee, and you give up the win. Season-long bets can’t be cashed out unless the commissioner opens one up. A
            cashed-out bet still counts toward its limit. Cash out opens a few minutes after a bet.
          </li>
          <li>Betting closes at the week’s first NFL kickoff, or sooner if a score changes.</li>
          <li>
            No betting against your own team. In your own game you can only bet your team to win, and you can’t bet
            yourself to have the week’s lowest score or to finish last.
          </li>
          <li>Everything else is open, including futures on the team you’re playing.</li>
          <li>Other people see your bets after that week closes.</li>
          <li>Bets settle when final scores are entered. A tie on a game bet is refunded.</li>
          <li>Highest and lowest scorer count teams with a matchup that week. Teams tied for it all win.</li>
          <li>The commissioner can cancel an obvious pricing mistake and refund it.</li>
          <li>Most Wonk Bucks after Week 17 picks their Week 1 opponent next season. Place at least one bet to qualify.</li>
        </ul>
      </details>

      {showParlaySlip && state && posted && week !== null && (
        <ParlaySlip
          legs={parlayLegs}
          guest={looking}
          onSignIn={startSignIn}
          week={posted.week}
          games={games}
          teams={teams}
          teamList={teamList}
          state={state}
          blocked={parlayLegs.map((leg) => blocked(leg.line)).find((reason) => reason !== null) ?? null}
          act={act}
          onRemove={(key) => setLegs(parlayLegs.filter((l) => l.line.key !== key).map((l) => ({ key: l.line.key, price: l.seenPrice, line: l.seenLine })))}
          onAccept={() => setLegs(parlayLegs.map((l) => ({ key: l.line.key, price: l.line.price, line: l.line.line })))}
          onClear={() => setLegs([])}
          onPlaced={() => {
            setLegs([]);
            onToast('Parlay placed. It’s in My Bets.');
          }}
        />
      )}

      {slip && slipLine && state && posted && (
        <BetSlip
          key={slipLine.key}
          line={slipLine}
          seenPrice={slip.price}
          seenLine={slip.line}
          guest={looking}
          onSignIn={startSignIn}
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
