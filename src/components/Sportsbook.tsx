'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { useBook } from '../hooks/useBook';
import { blockedReason, boardChanges, buildBoard, featuredParlays, postPayload, slipFromPicks, type BoardLine, type FeaturedParlay } from '../lib/book';
import { formatPrice, PARLAY, parlayPrice } from '../lib/odds';
import type { BracketContext } from '../lib/bracketOdds';
import type { ChallengeState } from '../lib/challenge';
import type { GameModel, SimulationResult, TeamRecord } from '../lib/simulator';
import type { Game, Side, TeamInfo } from '../lib/types';
import { needsLines, SignIn, Wallet, type Act } from './book/Account';
import { BetManager } from './book/BetManager';
import { BoostBanner, FreeParlayBanner, FuturesBoard, GameLinesBoard, PropsBoard } from './book/Markets';
import { easternTime, type Counter } from './book/parts';
import { Leaders, MyBets } from './book/Records';
import { Slip, type Pick } from './book/Slip';
import { Heading, Section, Segmented, type TeamLookup } from './ui';

type View = 'games' | 'props' | 'futures' | 'mine' | 'leaders' | 'manager';
type LinesView = 'games' | 'props' | 'futures';
const isLines = (v: View): v is LinesView => v === 'games' || v === 'props' || v === 'futures';

/** Used only for the read-only preview when betting isn't set up. */
const PREVIEW_SETTINGS = { commissioner: '', bankroll: 1000, maxStake: 250, maxPropStake: 250, maxFutureStake: 250, maxParlayStake: 250 };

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
  request,
  onRequestHandled,
  bracketInputs,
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
  /** Winners picked on another page, to put on the slip as a parlay. */
  request?: Record<string, Side> | null;
  onRequestHandled?: () => void;
  /** What the Wonk Bracket winner prices need besides the challenge entries. */
  bracketInputs?: Omit<BracketContext, 'entries' | 'seeds'>;
}) {
  const { state, status, act, signOut } = book;
  const [chosenView, setView] = useState<View>('games');
  // The page Lines opens on, so coming back from My Bets lands where you left.
  const [lastLines, setLastLines] = useState<LinesView>('games');
  const [signingIn, setSigningIn] = useState(false);
  // Everything tapped so far, with the price it had then. Two or more picks make a parlay unless it's switched off.
  const [picks, setPicks] = useState<Array<{ key: string; price: number; line: number | null }>>([]);
  const [asParlay, setAsParlay] = useState(true);

  // The week this page would price, from its own copy of the scores.
  const localWeek = useMemo(() => {
    const waiting = games.filter((g) => g.status !== 'final').map((g) => g.week);
    return waiting.length ? Math.min(...waiting) : null;
  }, [games]);
  // The bracket challenge's locked entries, for the Wonk Bracket winner prices. Only the banker prices a board.
  const [challenge, setChallenge] = useState<ChallengeState | null>(null);
  const actRef = useRef(act);
  actRef.current = act;
  useEffect(() => {
    if (!state?.me?.commissioner) return;
    let live = true;
    void actRef.current('challenge', {}).then((reply) => {
      if (live && reply.challenge?.locked) setChallenge(reply.challenge);
    });
    return () => {
      live = false;
    };
  }, [state?.me?.commissioner]);
  const bracket = useMemo<BracketContext | null>(
    () =>
      challenge && bracketInputs && challenge.seeds.playoff && challenge.seeds.consolation
        ? { ...bracketInputs, entries: challenge.entries, seeds: { playoff: challenge.seeds.playoff, consolation: challenge.seeds.consolation } }
        : null,
    [challenge, bracketInputs],
  );
  const localBoard = useMemo(
    () => (sim && localWeek !== null ? buildBoard(localWeek, games, models, sim, bracket) : null),
    [sim, localWeek, games, models, bracket],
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
  // The picks that are still on the board, with today's prices.
  const slipPicks: Pick[] = posted?.open
    ? picks.flatMap((pick) => {
        const line = posted.lines.find((l) => l.key === pick.key);
        return line ? [{ line, seenPrice: pick.price, seenLine: pick.line }] : [];
      })
    : [];
  const keep = () => slipPicks.map((p) => ({ key: p.line.key, price: p.seenPrice, line: p.seenLine }));

  const togglePick = (line: BoardLine) => {
    if (slipPicks.some((p) => p.line.key === line.key)) {
      setPicks(keep().filter((p) => p.key !== line.key));
      return;
    }
    const reason = line.suspended ? (line.why ?? 'This line is down right now.') : blocked(line);
    if (reason) {
      onToast(reason);
      return;
    }
    setPicks([...keep(), { key: line.key, price: line.price, line: line.line }]);
  };

  // Picks sent over from the Picks or My Path page. They wait for the lines to load, then fill the slip with the
  // moneyline on each winner and say what couldn't be added.
  useEffect(() => {
    if (!request || (!state && status !== 'unavailable')) return;
    const name = (id: string) => teams[id]?.name ?? id;
    if (!posted?.open) {
      onToast(closed ? 'Betting is closed for this week.' : 'No prices are up yet, so there’s nothing to bet.');
    } else {
      const { keys, skipped } = slipFromPicks(posted.lines, weekGames, request, blocked);
      const wanted = Object.keys(request).filter((id) => weekGames.some((g) => g.id === id)).length;
      if (!keys.length) {
        onToast(skipped.length ? `Couldn’t add those picks. ${name(skipped[0].teamId)}: ${skipped[0].why}` : 'None of those games are on this week’s board.');
      } else {
        setAsParlay(true);
        setPicks(
          keys.flatMap((key) => {
            const line = posted.lines.find((l) => l.key === key);
            return line ? [{ key, price: line.price, line: line.line }] : [];
          }),
        );
        setView('games');
        setLastLines('games');
        const left = skipped.length
          ? ` Left out ${skipped.map((s) => `${name(s.teamId)} to win (${s.why.replace(/\.$/, '')})`).join(', ')}.`
          : '';
        onToast(`${keys.length} of ${wanted} picks added to your slip.${left}`);
      }
    }
    onRequestHandled?.();
    // The request is handled once. Later renders of the same one must do nothing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request, state, status, posted]);

  // Ready-made parlays: the same slip and the same checks, just filled in.
  const featured =
    view === 'games' && posted?.open
      ? featuredParlays(posted.lines, blocked).flatMap((p) => {
          const price = parlayPrice(p.keys.map((key) => posted.lines.find((l) => l.key === key)?.price ?? 0));
          return price === null ? [] : [{ ...p, price }];
        })
      : [];
  const pickFeatured = (parlay: FeaturedParlay) => {
    if (!posted) return;
    setAsParlay(true);
    setPicks(
      parlay.keys.flatMap((key) => {
        const line = posted.lines.find((l) => l.key === key);
        return line ? [{ key, price: line.price, line: line.line }] : [];
      }),
    );
  };

  const counter: Counter = {
    open: posted !== null && posted.open,
    selected: (key) => slipPicks.some((p) => p.line.key === key),
    blocked,
    pick: togglePick,
  };
  /** A guest who wants to place the bet: open the sign in card at the top. */
  const startSignIn = () => {
    setSigningIn(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const showSlip = (view === 'games' || view === 'props' || view === 'futures') && slipPicks.length > 0;

  const post = async () => {
    if (!localBoard || localWeek === null) return { error: 'Prices aren’t ready yet.' };
    const finals = games.filter((g) => g.status === 'final');
    const points = finals.reduce((sum, g) => sum + g.scoreA + g.scoreB, 0);
    return act('post', {
      week: localWeek,
      finals: finals.length,
      points: Math.round(points * 100) / 100,
      ...postPayload(localWeek, games, models, localBoard),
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
          {state?.nextWeek ? `Week ${state.nextWeek} lines aren’t up yet.` : 'No lines are up right now.'}
        </p>
      );
    }
    const featured =
      view !== 'futures' ? (
        <>
          <FreeParlayBanner week={week} settings={settings} bets={state?.me?.bets} />
          <BoostBanner week={week} settings={settings} bets={state?.me?.bets} />
        </>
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
        />
        </>
      );
    }
    if (view === 'props') {
      return (
        <>
          {featured}
          <PropsBoard
            lines={lines}
            week={week}
            teams={teams}
            counter={counter}
            cap={settings.maxPropStake}
            myTeamId={me ?? myTeamId}
          />
        </>
      );
    }
    return (
      <FuturesBoard
        lines={lines}
        teams={teams}
        counter={counter}
        cap={settings.maxFutureStake ?? 250}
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
    <div className={`mx-auto max-w-2xl space-y-4 ${showSlip ? 'pb-[26rem]' : ''}`}>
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
              setPicks([]);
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
        value={isLines(view) ? 'lines' : view}
        onChange={(next) => setView(next === 'lines' ? lastLines : next)}
        compact
        options={[
          { value: 'lines' as const, label: 'Lines' },
          ...(looking ? [] : [{ value: 'mine' as const, label: 'My Bets' }]),
          { value: 'leaders' as const, label: 'Leaders' },
          ...(banker
            ? [{ value: 'manager' as const, label: state && needsLines(state) ? 'Book •' : 'Book' }]
            : []),
        ]}
      />
      {isLines(view) && (
        <Segmented
          label="Lines"
          value={view}
          onChange={(next) => {
            setView(next);
            setLastLines(next);
          }}
          compact
          options={[
            { value: 'games' as const, label: 'Games' },
            { value: 'props' as const, label: 'Props' },
            { value: 'futures' as const, label: 'Futures' },
          ]}
        />
      )}

      {view === 'games' && posted?.open && (
        <div className="space-y-2">
          {featured.length > 0 && (
            <div>
              <p className="pb-1 text-sm text-muted">Ready-made parlays</p>
              <div className="flex flex-wrap gap-2">
                {featured.map((p) => {
                  const on = slipPicks.length === p.keys.length && p.keys.every((key) => slipPicks.some((x) => x.line.key === key));
                  return (
                    <button
                      key={p.id}
                      type="button"
                      data-featured={p.id}
                      aria-pressed={on}
                      onClick={() => pickFeatured(p)}
                      className={`min-h-10 rounded-full px-3 text-sm font-semibold ${on ? 'bg-accent text-page' : 'bg-raised text-ink'}`}
                    >
                      {p.title} <span className="tabular-nums">{formatPrice(p.price)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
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
            Limits: ${settings.maxStake} on a game line, ${settings.maxPropStake} on a weekly prop, ${settings.maxFutureStake ?? 250} on a season-long pick.
          </li>
          <li>
            Parlays: {PARLAY.minLegs} to {PARLAY.maxLegs} game lines from different matchups. More legs, bigger house edge. ${settings.maxParlayStake} a
            week in total.
          </li>
          <li>Prices and numbers move as bets come in. Your bet keeps the one you got and can’t be cancelled.</li>
          <li>Extra numbers on one question (alt spreads, team totals, weekly over/unders) share one limit.</li>
          {state?.settings.boost?.enabled && (
            <li>
              Boost: once a week, up to ${state.settings.boost.maxStake ?? 25} on a single bet. Not for parlays or cash out.
            </li>
          )}
          {state?.settings.freeParlay?.enabled && (
            <li>
              Free parlay: once a week, ${state.settings.freeParlay.stake} on the house for {state.settings.freeParlay.minLegs ?? 3} or more legs. A win
              pays the profit. A loss costs nothing. No sell-back.
            </li>
          )}
          <li>Cash out: before betting closes, sell a game or weekly bet back for its worth less {Math.round((state?.settings.cashout?.margin ?? 0.2) * 100)}%, or {Math.round((state?.settings.cashout?.liveMargin ?? 0.25) * 100)}% once games start.</li>
          <li>Betting closes at the week’s first kickoff, or sooner if a score changes.</li>
          <li>No betting against your own team. In your own game, only your team to win. Futures on your own team are open, and you can back it to outscore any other team.</li>
          <li>Other people see your bets once the week closes.</li>
          <li>Ties on game bets and exact numbers are refunded. Tied highest or lowest scorers all win.</li>
          <li>Season markets settle after Week 14. Biggest mover settles after the bracket.</li>
          <li>The commissioner can cancel an obvious pricing mistake.</li>
          <li>Wonk Book prize: most Wonk Bucks after Week 17 picks their Week 1 opponent in 2027. Place at least one bet to qualify. (The Wonk Bracket has its own prize.)</li>
        </ul>
      </details>

      {/* The slip floats over the page, so leave room under the last row to scroll it clear. */}
      {showSlip && <div aria-hidden data-slip-room className="h-[50dvh] lg:hidden" />}
      {showSlip && state && posted && (
        <Slip
          picks={slipPicks}
          asParlay={asParlay}
          onAsParlay={setAsParlay}
          guest={looking}
          onSignIn={startSignIn}
          week={posted.week}
          games={games}
          teams={teams}
          teamList={teamList}
          state={state}
          blocked={blocked}
          act={act}
          onRemove={(keys) => setPicks(keep().filter((p) => !keys.includes(p.key)))}
          onAccept={() => setPicks(slipPicks.map((p) => ({ key: p.line.key, price: p.line.price, line: p.line.line })))}
          onClear={() => {
            setPicks([]);
            setAsParlay(true);
          }}
          onUseMatchup={(line) => setPicks([{ key: line.key, price: line.price, line: line.line }])}
          onPlaced={(message) => {
            setAsParlay(true);
            onToast(message);
          }}
        />
      )}
    </div>
  );
}
