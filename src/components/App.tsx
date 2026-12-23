'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useBook } from '../hooks/useBook';
import { Challenge } from './Challenge';
import { useSimulation } from '../hooks/useSimulation';
import { buildOfficialSlots, computeBracket, type BracketPicks } from '../lib/bracket';
import { SLOTS, type BracketId, type SlotId } from '../lib/bracketShape';
import { REGULAR_SEASON_WEEKS } from '../lib/rules';
import { analyzePaths, computeStandings, modelGames, tiebreakOutlook } from '../lib/scenario';
import { buildSeason } from '../lib/season';
import { decodeScenario, encodeScenario, STATE_PARAM } from '../lib/shareState';
import { logVisit } from '../lib/visit';
import { currentBracketWeek, DEFAULT_VIEW, formatHash, parseHash, type TabId, type ViewState } from '../lib/viewState';
import {
  applyPicks,
  computeClinch,
  currentStandings,
  DEFAULT_SETTINGS,
  estimateStrengths,
  type Picks,
} from '../lib/simulator';
import type { LeagueData, Side } from '../lib/types';
import { AccountPanel, HeaderAccount } from './book/Account';
import { InstallPrompt } from './InstallPrompt';
import { NewVersion } from './NewVersion';
import { TeamPrompt } from './TeamPrompt';
import { Brackets } from './Brackets';
import { Money } from './Money';
import { MyPath } from './MyPath';
import { PageViews } from './PageViews';
import { PickGames } from './PickGames';
import { Research } from './Research';
import { Sportsbook } from './Sportsbook';
import { Standings } from './Standings';
import { Segmented, type TeamLookup } from './ui';

const TABS = [
  { id: 'picks', label: 'Picks' },
  { id: 'path', label: 'My Path' },
  { id: 'bracket', label: 'Bracket' },
  { id: 'odds', label: 'Wonk Book' },
  { id: 'research', label: 'Research' },
] as const satisfies ReadonlyArray<{ id: TabId; label: string }>;

const TEAM_KEY = 'wonk-my-team';
const GUEST_KEY = 'wonk-guest';
/** The picks this browser tab last wrote to the address, so a refresh stays quiet. */
const OWN_PICKS_KEY = 'wonk-own-picks';
const NO_PICKS: Picks = {};
const settings = DEFAULT_SETTINGS;

/** "2026-12-01" as "Dec 1". Anything else is shown as written. */
function shortDate(day: string): string {
  const date = new Date(`${day}T12:00:00Z`);
  return Number.isNaN(date.getTime())
    ? day
    : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function App({ data, showOdds = false }: { data: LeagueData; showOdds?: boolean }) {
  // Once every regular-season game is final there is nothing left to pick or chase, so Picks and My Path
  // give way to the playoffs.
  const regularOver = data.games.filter((g) => g.week <= REGULAR_SEASON_WEEKS).every((g) => g.status === 'final');
  const firstTab: TabId = regularOver ? 'bracket' : 'picks';
  const [view, setView] = useState<ViewState>({
    ...DEFAULT_VIEW,
    tab: firstTab,
    bracketWeek: currentBracketWeek(data.games),
  });
  /** The address is only rewritten once it has been read. */
  const [addressRead, setAddressRead] = useState(false);
  const tab: TabId = regularOver && (view.tab === 'picks' || view.tab === 'path') ? 'bracket' : view.tab;
  /** The part of the Playoffs tab in view. The challenge needs the sportsbook sign-in, so without one it is skipped. */
  const playoffView = !showOdds && view.playoffs === 'challenge' ? 'bracket' : view.playoffs;
  const tabs = TABS.filter((t) => (t.id !== 'odds' || showOdds) && !(regularOver && (t.id === 'picks' || t.id === 'path')))
    .map((t) => (t.id === 'bracket' && regularOver ? { ...t, label: 'Playoffs' } : t));
  const show = (change: Partial<ViewState>) => setView((prev) => ({ ...prev, ...change }));
  const [accountOpen, setAccountOpen] = useState(false);
  const [teamRead, setTeamRead] = useState(false);
  const [teamSkipped, setTeamSkipped] = useState(false);
  /** Someone outside the league, looking at the lines. */
  const [guest, setGuest] = useState(false);
  const book = useBook(showOdds && (tab === 'odds' || accountOpen || (tab === 'bracket' && regularOver)));
  const [picks, setPicks] = useState<Picks>({});
  // Winners to carry onto the Sportsbook slip. The Sportsbook takes them when it opens and clears this.
  const [betRequest, setBetRequest] = useState<Picks | null>(null);
  const [bracketPicks, setBracketPicks] = useState<BracketPicks>({});
  const [myTeamId, setMyTeamId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; link?: string } | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);

  const showToast = useCallback((message: string, link?: string) => {
    window.clearTimeout(toastTimer.current);
    setToast({ message, link });
    // A link that has to be copied by hand stays until dismissed.
    if (!link) toastTimer.current = window.setTimeout(() => setToast(null), 3000);
  }, []);

  const teams: TeamLookup = useMemo(() => Object.fromEntries(data.teams.map((t) => [t.id, t])), [data.teams]);
  const sortedTeams = useMemo(() => [...data.teams].sort((a, b) => a.name.localeCompare(b.name)), [data.teams]);
  const managerList = useMemo(
    () => [...data.teams].sort((a, b) => a.manager.localeCompare(b.manager)),
    [data.teams],
  );
  const season = useMemo(() => buildSeason(data), [data]);
  const strengths = useMemo(
    () => estimateStrengths(season.baseline, season.open, settings.sigmaBase, data.outlook),
    [season, data.outlook],
  );
  const official = useMemo(() => buildOfficialSlots(season.playoffGames, strengths, settings), [season, strengths]);

  const bracketInputs = useMemo(() => ({ strengths, official, sigma: settings.sigmaBase }), [strengths, official]);

  // Reality: no picks applied.
  const realGames = useMemo(() => applyPicks(season.open, NO_PICKS), [season]);
  const models = useMemo(() => modelGames(realGames, strengths, settings), [realGames, strengths]);
  const records = useMemo(() => currentStandings(season.baseline, realGames), [season, realGames]);
  const realClinch = useMemo(() => computeClinch(season.baseline, realGames), [season, realGames]);
  const realTable = useMemo(
    () => computeStandings(season.baseline, realGames, models, realClinch),
    [season, realGames, models, realClinch],
  );

  // The scenario on screen: reality plus picks. All of it is instant.
  const scenarioGames = useMemo(() => applyPicks(season.open, picks), [season, picks]);
  const scenarioKey = scenarioGames
    .filter((g) => g.pick)
    .map((g) => `${g.id}:${g.pick}`)
    .join(',');
  const hasPicks = scenarioKey !== '';
  const clinch = useMemo(() => computeClinch(season.baseline, scenarioGames), [season, scenarioGames]);
  const table = useMemo(
    () => computeStandings(season.baseline, scenarioGames, models, clinch),
    [season, scenarioGames, models, clinch],
  );

  // Percentages need the simulator, which runs in the background.
  const realInput = useMemo(
    () => ({ key: '', teams: season.baseline, games: realGames, official, settings, outlook: data.outlook }),
    [season, realGames, official, data.outlook],
  );
  const scenarioInput = useMemo(
    () =>
      hasPicks
        ? { key: scenarioKey, teams: season.baseline, games: scenarioGames, official, settings, outlook: data.outlook }
        : null,
    [hasPicks, scenarioKey, season, scenarioGames, official, data.outlook],
  );
  const realSnapshot = useSimulation(realInput);
  const scenarioSnapshot = useSimulation(scenarioInput);
  const realSim = realSnapshot?.simulation ?? null;
  const shownSnapshot = hasPicks ? scenarioSnapshot : realSnapshot;
  const scenarioSim = shownSnapshot && shownSnapshot.key === scenarioKey ? shownSnapshot.simulation : null;

  const brackets = useMemo(() => {
    const order = table.rows.map((r) => r.teamId);
    return {
      playoff: computeBracket('playoff', order.slice(0, 6), strengths, settings, official, bracketPicks),
      consolation: computeBracket('consolation', order.slice(6, 12), strengths, settings, official, bracketPicks),
    };
  }, [table, strengths, official, bracketPicks]);

  /** One bracket worked out with a different set of winners, leaving what is on screen alone. */
  const runBracket = useCallback(
    (bracket: BracketId, winners: BracketPicks) => {
      const order = table.rows.map((r) => r.teamId);
      return computeBracket(
        bracket,
        bracket === 'playoff' ? order.slice(0, 6) : order.slice(6, 12),
        strengths,
        settings,
        official,
        winners,
      );
    },
    [table, strengths, official],
  );

  /** Fills every game still open in one bracket, either with the favorites or by rolling each game's odds. */
  const playOut = (bracket: BracketId, mode: 'favorites' | 'roll') => {
    const winners: BracketPicks = Object.fromEntries(
      Object.entries(bracketPicks).filter(([id]) => !id.startsWith(`${bracket}-`)),
    );
    const own: BracketPicks = {};
    for (const slot of SLOTS) {
      const game = runBracket(bracket, own).games[slot];
      if (game.winner || game.official?.isFinal) continue;
      const [top, bottom] = [game.sides[0][0], game.sides[1][0]];
      if (game.sides[0].length !== 1 || game.sides[1].length !== 1) continue;
      const topWins = mode === 'favorites' ? top.winIfThere >= 0.5 : Math.random() < top.winIfThere;
      own[`${bracket}-${slot}` as SlotId] = (topWins ? top : bottom).teamId;
    }
    setBracketPicks({ ...winners, ...own });
  };

  // My Path shows the team in the link if there is one, otherwise yours.
  const pathTeamId = view.pathTeam ?? myTeamId;
  // One count per screen shown, tagged with the team this browser picked or signed in as.
  const screenName = formatHash(tab === 'path' ? { ...view, pathTeam: pathTeamId } : view);
  useEffect(() => {
    if (addressRead && teamRead && showOdds) logVisit(screenName, myTeamId);
  }, [addressRead, teamRead, showOdds, screenName, myTeamId]);
  const analysis = useMemo(
    () => (pathTeamId && tab === 'path' ? analyzePaths(season.baseline, realGames, models, pathTeamId) : null),
    [pathTeamId, tab, season, realGames, models],
  );
  const planRow = useMemo(() => {
    if (!analysis?.plan) return undefined;
    const planGames = applyPicks(season.open, analysis.plan.picks);
    const planTable = computeStandings(season.baseline, planGames, models, computeClinch(season.baseline, planGames));
    return planTable.rows.find((r) => r.teamId === pathTeamId);
  }, [analysis, season, models, pathTeamId]);
  const outlook = useMemo(
    () => (pathTeamId ? tiebreakOutlook(season.baseline, realGames, pathTeamId) : null),
    [pathTeamId, season, realGames],
  );

  const teamIds = useMemo(() => data.teams.map((t) => t.id), [data.teams]);

  /** Reads the screen named after the # in the address. */
  const readAddress = (prev: ViewState): ViewState => {
    const next = parseHash(window.location.hash, prev, teamIds);
    if (next.tab === 'odds' && !showOdds) return { ...next, tab: firstTab };
    return regularOver && (next.tab === 'picks' || next.tab === 'path') ? { ...next, tab: 'bracket' } : next;
  };

  // After mount: remembered team, shared picks and the screen in the address.
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(TEAM_KEY);
      if (saved && teamIds.includes(saved)) setMyTeamId(saved);
      else if (window.localStorage.getItem(GUEST_KEY) === '1') setGuest(true);
    } catch {
      // Storage can be blocked. The team just isn't remembered.
    }
    setTeamRead(true);
    const encoded = new URLSearchParams(window.location.search).get(STATE_PARAM);
    if (encoded) {
      const decoded = decodeScenario(encoded, season.open, data.teams);
      let own = false;
      try {
        own = window.sessionStorage.getItem(OWN_PICKS_KEY) === encoded;
      } catch {
        // Without storage, a refresh shows the message again.
      }
      if (decoded) {
        setPicks(decoded.picks);
        setBracketPicks(decoded.bracket);
        if (!own) showToast('Showing the picks from this link');
      } else {
        showToast('That share link couldn’t be read.');
      }
    }
    setView(readAddress);
    setAddressRead(true);
    const onAddressChange = () => setView(readAddress);
    window.addEventListener('hashchange', onAddressChange);
    window.addEventListener('popstate', onAddressChange);
    return () => {
      window.removeEventListener('hashchange', onAddressChange);
      window.removeEventListener('popstate', onAddressChange);
    };
    // Runs once. Later data refreshes must not undo the person's picks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** The address for a screen, carrying the picks so it can be shared as is. */
  const addressFor = (screen: ViewState): URL => {
    const url = new URL(window.location.href);
    if (hasPicks || Object.keys(bracketPicks).length) {
      url.searchParams.set(STATE_PARAM, encodeScenario(picks, bracketPicks));
    } else {
      url.searchParams.delete(STATE_PARAM);
    }
    url.hash = formatHash(screen);
    return url;
  };

  // The address always matches the screen, so a refresh or a copied address
  // brings back the same tab, team and picks.
  useEffect(() => {
    if (!addressRead) return;
    const url = addressFor(view.tab === 'path' ? { ...view, pathTeam: pathTeamId } : view);
    const encoded = url.searchParams.get(STATE_PARAM);
    try {
      if (encoded) window.sessionStorage.setItem(OWN_PICKS_KEY, encoded);
    } catch {
      // Only affects whether a message shows after a refresh.
    }
    if (url.toString() !== window.location.href) window.history.replaceState(window.history.state, '', url);
    // addressFor reads picks and bracketPicks, which are listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addressRead, view, pathTeamId, picks, bracketPicks, hasPicks]);

  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  // A Sportsbook session from an earlier visit says whose device this is.
  const signedInTeam = book.state?.me?.teamId ?? null;
  useEffect(() => {
    if (teamRead && signedInTeam && !myTeamId) rememberTeam(signedInTeam);
    // rememberTeam only sets state and storage.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teamRead, signedInTeam, myTeamId]);

  const go = (next: TabId) => {
    const screen: ViewState = { ...view, tab: next };
    window.history.pushState(
      window.history.state,
      '',
      addressFor(next === 'path' ? { ...screen, pathTeam: pathTeamId } : screen),
    );
    setView(screen);
    window.scrollTo({ top: 0 });
  };

  /** Remembers who this is, so My Path opens on their team. */
  const rememberTeam = (id: string) => {
    setMyTeamId(id);
    try {
      window.localStorage.setItem(TEAM_KEY, id);
    } catch {
      // Not remembered, which is fine.
    }
  };

  const chooseGuest = () => {
    setGuest(true);
    setTeamSkipped(true);
    try {
      window.localStorage.setItem(GUEST_KEY, '1');
    } catch {
      // Not remembered, which is fine.
    }
    if (showOdds) go('odds');
  };

  const leaveGuest = () => {
    setGuest(false);
    try {
      window.localStorage.removeItem(GUEST_KEY);
    } catch {
      // Not remembered, which is fine.
    }
  };

  const chooseTeam = (id: string) => {
    leaveGuest();
    setMyTeamId(id);
    show({ pathTeam: id });
    // The Sportsbook name follows the team, so a different team means a new sign in.
    if (book.state?.me && book.state.me.teamId !== id) void book.signOut();
    try {
      window.localStorage.setItem(TEAM_KEY, id);
    } catch {
      // Not remembered, which is fine.
    }
  };

  const pick = (gameId: string, side: Side | undefined) =>
    setPicks((prev) => {
      const next = { ...prev };
      if (side) next[gameId] = side;
      else delete next[gameId];
      return next;
    });

  /** Takes a set of picked winners to the Sportsbook, where they become a parlay on the slip. */
  const betPicks = (winners: Picks) => {
    setBetRequest({ ...winners });
    go('odds');
  };

  const fillFavorites = () =>
    setPicks((prev) => {
      const next = { ...prev };
      for (const g of realGames) {
        if (g.status !== 'final' && !next[g.id]) next[g.id] = models[g.id].modelProbA >= 0.5 ? 'A' : 'B';
      }
      return next;
    });

  const copyLink = async (screen: ViewState, copied: string) => {
    const url = addressFor(screen.tab === 'path' ? { ...screen, pathTeam: pathTeamId } : screen);
    url.searchParams.delete('preview');
    if (await copyText(url.toString())) showToast(copied);
    else showToast('Copy this link to share:', url.toString());
  };

  const seedNote = regularOver
    ? ''
    : table.pickedCount === 0
      ? 'Seeded from the current standings.'
      : table.mode === 'complete'
        ? 'Seeded from your scenario.'
        : 'Seeded from the standings with your picks.';

  const nav = (className: string, itemClass: (active: boolean) => string) => (
    <nav aria-label="Sections" className={className}>
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          aria-current={tab === t.id ? 'page' : undefined}
          onClick={() => go(t.id)}
          className={itemClass(tab === t.id)}
        >
          {t.label}
        </button>
      ))}
    </nav>
  );

  return (
    <>
      {addressRead && <PageViews screen={screenName} />}
      <header className="border-b border-line">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-3 py-3 sm:px-6">
          <div className="min-w-0 flex-1">
            <h1 className="text-base font-extrabold leading-tight sm:truncate sm:text-lg">Wonk Football League</h1>
            <p className="truncate text-xs text-muted">2026 Playoff Machine · {data.updatedLabel}</p>
          </div>
          {nav(
            'hidden gap-1 lg:flex',
            (active) =>
              `min-h-10 rounded-full px-4 text-sm font-semibold ${active ? 'bg-raised text-ink' : 'text-muted hover:text-ink'}`,
          )}
          {teamRead && (
            <HeaderAccount myTeamId={myTeamId} teams={teams} open={accountOpen} onToggle={() => setAccountOpen(!accountOpen)} />
          )}
          <button
            type="button"
            onClick={() => copyLink(view, 'Link to this screen copied')}
            className="min-h-10 shrink-0 rounded-full bg-raised px-4 text-sm font-semibold"
          >
            Share
          </button>
        </div>
        {accountOpen && (
          <div className="mx-auto max-w-6xl px-3 pb-3 sm:px-6">
            <AccountPanel
              state={book.state}
              unavailable={book.status === 'unavailable'}
              showBook={showOdds}
              myTeamId={myTeamId}
              teams={teams}
              teamList={managerList}
              onChooseTeam={chooseTeam}
              act={book.act}
              signOut={() => {
                setAccountOpen(false);
                void book.signOut();
              }}
              onSignedIn={(id) => {
                if (id !== myTeamId) rememberTeam(id);
                setAccountOpen(false);
                go('odds');
              }}
              onOpenBook={() => {
                setAccountOpen(false);
                go('odds');
              }}
            />
          </div>
        )}
      </header>

      <main className="mx-auto max-w-6xl space-y-4 px-4 pb-40 pt-5 sm:px-6 lg:pb-10">
        {data.isSample && (
          <p role="note" className="rounded-xl bg-bye-soft px-3 py-2 text-sm text-bye">
            Showing a made-up sample league.
          </p>
        )}

        {teamRead && !myTeamId && !teamSkipped && !guest && tab !== 'path' && (
          <TeamPrompt
            teamList={managerList}
            onChoose={chooseTeam}
            onSkip={() => setTeamSkipped(true)}
            onGuest={showOdds ? chooseGuest : undefined}
          />
        )}

        {tab === 'picks' && (
          <PickGames
            teams={teams}
            games={season.open}
            models={models}
            records={records}
            picks={picks}
            myTeamId={myTeamId}
            myRow={table.rows.find((r) => r.teamId === myTeamId)}
            onPick={pick}
            onFillFavorites={fillFavorites}
            onClear={() => setPicks({})}
            onBet={showOdds ? () => betPicks(picks) : undefined}
            standings={
              <Standings
                table={table}
                teams={teams}
                clinch={clinch}
                sim={scenarioSim}
                myTeamId={myTeamId}
              />
            }
          />
        )}

        {tab === 'path' && (
          <MyPath
            teamList={sortedTeams}
            teams={teams}
            teamId={pathTeamId}
            onChooseTeam={chooseTeam}
            onCopyLink={() => copyLink(view, 'Path link copied')}
            standings={realTable}
            clinch={realClinch}
            sim={realSim}
            games={season.open}
            analysis={analysis}
            planRow={planRow}
            outlook={outlook}
            hasPicks={hasPicks}
            onBet={showOdds ? betPicks : undefined}
            onTryScenario={(scenarioPicks) => {
              setPicks(scenarioPicks);
              setBracketPicks({});
              go('picks');
              showToast('Picks filled with that scenario');
              window.setTimeout(() => {
                if (window.matchMedia('(max-width: 1023px)').matches) {
                  document.getElementById('standings')?.scrollIntoView();
                }
              }, 50);
            }}
          />
        )}

        {tab === 'bracket' && regularOver && (
          <div className="mb-6">
            <Segmented
              label="Playoffs section"
              value={playoffView}
              onChange={(playoffs) => show({ playoffs })}
              options={[
                ...(showOdds ? [{ value: 'challenge' as const, label: 'Challenge' }] : []),
                { value: 'bracket' as const, label: 'Bracket' },
                { value: 'odds' as const, label: 'Odds' },
                { value: 'money' as const, label: 'Money' },
              ]}
            />
          </div>
        )}

        {tab === 'bracket' && regularOver && showOdds && playoffView === 'challenge' && (
          <Challenge
            ask={book.ask}
            games={data.games}
            teams={teams}
            myTeamId={myTeamId}
            signedIn={book.state?.me?.teamId ?? null}
            onSignIn={() => setAccountOpen(true)}
          />
        )}

        {tab === 'bracket' && regularOver && playoffView === 'money' && (
          <div className="mx-auto max-w-2xl space-y-6">
            <Money sim={realSim} clinch={realClinch} teams={teams} myTeamId={myTeamId} />
          </div>
        )}

        {tab === 'bracket' && (!regularOver || playoffView !== 'money') && (!regularOver || playoffView !== 'challenge' || !showOdds) && (
          <Brackets
            section={playoffView === 'odds' && regularOver ? 'odds' : 'bracket'}
            games={data.games}
            teamList={data.teams}
            bracket={view.bracket}
            week={view.bracketWeek}
            onBracket={(bracket) => show({ bracket })}
            onWeek={(bracketWeek) => show({ bracketWeek })}
            results={brackets}
            teams={teams}
            myTeamId={myTeamId}
            seedNote={seedNote}
            picks={{ ...brackets.playoff.picks, ...brackets.consolation.picks }}
            onPick={(id: SlotId, teamId) =>
              setBracketPicks((prev) => {
                const next = { ...prev };
                if (teamId) next[id] = teamId;
                else delete next[id];
                return next;
              })
            }
            run={runBracket}
            onPlayOut={playOut}
            onReset={(bracket: BracketId) =>
              setBracketPicks((prev) =>
                Object.fromEntries(Object.entries(prev).filter(([id]) => !id.startsWith(`${bracket}-`))),
              )
            }
          />
        )}

        {tab === 'odds' && (
          <Sportsbook
            games={data.games}
            models={{ ...models, ...modelGames(season.playoffGames, strengths, settings) }}
            sim={realSim}
            records={records}
            teams={teams}
            teamList={managerList}
            myTeamId={myTeamId}
            rosterAsOf={data.outlook?.asOf ?? null}
            rosterSavedAt={data.outlook?.savedAt ?? null}
            book={book}
            guest={guest}
            onGuest={chooseGuest}
            onSignedIn={(id) => {
              leaveGuest();
              if (id !== myTeamId) rememberTeam(id);
            }}
            onChangeTeam={() => setAccountOpen(true)}
            onToast={showToast}
            request={betRequest}
            onRequestHandled={() => setBetRequest(null)}
            bracketInputs={bracketInputs}
          />
        )}

        {tab === 'research' && (
          <Research
            data={data}
            teams={teams}
            myTeamId={myTeamId}
            view={view.research}
            onView={(research) => show({ research })}
            resultsWeek={view.resultsWeek}
            onResultsWeek={(resultsWeek) => show({ resultsWeek })}
          />
        )}
        {data.outlook && tab !== 'research' && (
          <p className="pt-2 text-xs text-muted">
            Projections as of {shortDate(data.outlook.asOf)}.
          </p>
        )}
        {showOdds && <p className="pt-1 text-xs text-muted">Visits are counted by team to improve the site.</p>}
      </main>

      {nav(
        'fixed inset-x-0 bottom-0 z-40 grid auto-cols-fr grid-flow-col border-t border-line bg-card pb-[env(safe-area-inset-bottom)] lg:hidden',
        (active) =>
          `h-14 border-t-2 text-xs font-bold ${active ? 'border-accent text-accent' : 'border-transparent text-muted'}`,
      )}

      <NewVersion />
      {teamRead && <InstallPrompt />}

      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 top-3 z-50 flex justify-center px-3">
        {toast && (
          <div className="pointer-events-auto w-full max-w-sm rounded-xl border border-faint/50 bg-raised p-3 text-sm font-semibold text-ink shadow-xl shadow-black/50">
            <div className="flex items-start justify-between gap-3">
              <span>{toast.message}</span>
              <button type="button" aria-label="Dismiss" onClick={() => setToast(null)}>
                ✕
              </button>
            </div>
            {toast.link && (
              <input
                readOnly
                value={toast.link}
                onFocus={(e) => e.target.select()}
                className="mt-2 w-full rounded-md bg-page px-2 py-1 text-xs text-ink"
              />
            )}
          </div>
        )}
      </div>
    </>
  );
}
