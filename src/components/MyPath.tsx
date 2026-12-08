import { formatOdds, formatPoints, formatRecord, formatWhole, ordinal } from '../lib/format';
import { PAYOUTS, PLAYOFF_SPOTS, PUNISHMENT } from '../lib/rules';
import type { PathAnalysis, PathBucket, StandingRow, Standings, TiebreakOutlook } from '../lib/scenario';
import { rootingGuide, type ClinchInfo, type Picks, type SimulationResult } from '../lib/simulator';
import type { Game, Side, TeamInfo } from '../lib/types';
import { BracketList } from './BracketList';
import { Heading, oddsTone, Section, TeamSelect, type TeamLookup } from './ui';

const sideTeam = (game: Game, side: Side) => (side === 'A' ? game.teamAId : game.teamBId);
const otherTeam = (game: Game, side: Side) => (side === 'A' ? game.teamBId : game.teamAId);

function bucketLabel(results: string, opponents: string[]): string {
  if (results.length === 2 && results === 'WW') return 'Win both games';
  if (results.length === 2 && results === 'LL') return 'Lose both games';
  const parts = [...results].map((r, i) => `${r === 'W' ? 'beat' : 'lose to'} ${opponents[i]}`);
  const text = parts.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function bucketMeaning(b: PathBucket): string {
  if (b.inCount === 0 && b.pointsCount === 0) return 'No way in.';
  if (b.outCount === 0 && b.pointsCount === 0) return 'You’re in, whatever else happens.';
  if (b.outCount === 0) return 'Never ruled out, but it can come down to total points.';
  if (b.inCount === 0) return 'Needs help from other games, and then the points tiebreaker.';
  return 'Needs help from other games.';
}

export function MyPath({
  teamList,
  teams,
  teamId,
  onChooseTeam,
  standings,
  clinch,
  sim,
  games,
  analysis,
  planRow,
  outlook,
  hasPicks,
  onTryScenario,
  onBet,
  onCopyLink,
}: {
  teamList: readonly TeamInfo[];
  teams: TeamLookup;
  teamId: string | null;
  onChooseTeam: (id: string) => void;
  /** Real standings, without picks. */
  standings: Standings;
  clinch: Record<string, ClinchInfo>;
  sim: SimulationResult | null;
  games: readonly Game[];
  analysis: PathAnalysis | null;
  /** This team's standings row if the suggested path happens. */
  planRow: StandingRow | undefined;
  outlook: TiebreakOutlook | null;
  hasPicks: boolean;
  onTryScenario: (picks: Picks) => void;
  /** Back these winners at the Sportsbook. Only given when the Sportsbook is open to this person. */
  onBet?: (picks: Picks) => void;
  /** Copies a link that opens this team's path. */
  onCopyLink: () => void;
}) {
  if (!teamId || !analysis || !outlook) {
    return (
      <Section className="mx-auto max-w-2xl">
        <Heading title="Which team is yours?" hint="Pick once. This device will remember it." />
        <ul className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
          {teamList.map((t) => (
            <li key={t.id} className="border-t border-line">
              <button
                type="button"
                onClick={() => onChooseTeam(t.id)}
                className="min-h-14 w-full px-2 py-2 text-left hover:bg-card"
              >
                <b className="block text-sm">{t.name}</b>
                <span className="text-xs text-muted">{t.manager}</span>
              </button>
            </li>
          ))}
        </ul>
      </Section>
    );
  }

  const row = standings.rows.find((r) => r.teamId === teamId)!;
  const c = clinch[teamId];
  const odds = sim?.teams[teamId];
  const byId = new Map(games.map((g) => [g.id, g]));
  const ownGames = analysis.ownGameIds.map((id) => byId.get(id)!);
  const opponents = ownGames.map((g) => teams[g.teamAId === teamId ? g.teamBId : g.teamAId].name);
  const roots = sim ? rootingGuide(sim, games, teamId).slice(0, 3) : [];
  const seasonOver = standings.openCount === 0;
  const ahead = outlook.rivals.filter((r) => r.lead > 0);

  const headline = c.playoffClinched
    ? 'You’re in the playoffs'
    : c.eliminated
      ? 'Out of the playoff race'
      : seasonOver
        ? row.rank <= PLAYOFF_SPOTS
          ? 'You’re in the playoffs'
          : 'Out of the playoff race'
        : null;

  const playedOrder = analysis.plan
    ? analysis.plan.steps.map((step) => ({ step, game: byId.get(step.gameId)! }))
    : [];

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="space-y-2">
        <TeamSelect teams={teamList} value={teamId} onChange={onChooseTeam} />
        <button
          type="button"
          onClick={onCopyLink}
          className="min-h-11 w-full rounded-full bg-raised px-4 text-sm font-bold"
        >
          Copy link to this path
        </button>
      </div>
      {hasPicks && (
        <p className="text-sm text-muted">This page uses real results only. Your picks don’t change it.</p>
      )}

      <Section className="text-center">
        {headline ? (
          <p className={`text-2xl font-extrabold ${headline.startsWith('You') ? 'text-in' : 'text-bad'}`}>{headline}</p>
        ) : (
          <>
            <p className={`text-7xl font-extrabold tracking-tight tabular-nums ${odds ? oddsTone(odds.playoff) || 'text-accent' : ''}`}>{odds ? formatOdds(odds.playoff) : '…'}</p>
            <p className="mt-1 text-base font-semibold">chance to make the playoffs</p>
          </>
        )}
        <p className="mt-2 text-sm text-muted">
          {ordinal(row.rank)} place at {formatRecord(row.wins, row.losses, row.ties)} with {formatPoints(row.points)}{' '}
          points. Top {PLAYOFF_SPOTS} get in. Tied records go to total points.
        </p>
        {odds && (
          <dl className="mt-4 grid grid-cols-3 gap-2 border-t border-line pt-3">
            {[
              ['First-round bye', formatOdds(odds.bye, c.byeClinched, c.byeEliminated)],
              ['Win the title', formatOdds(odds.champion, false, c.eliminated)],
              [PUNISHMENT, formatOdds(odds.lastPlace, false, c.playoffClinched)],
            ].map(([label, value]) => (
              <div key={label}>
                <dd className="text-lg font-bold tabular-nums">{value}</dd>
                <dt className="text-xs text-muted">{label}</dt>
              </div>
            ))}
          </dl>
        )}
      </Section>

      {ownGames.length > 0 && !c.playoffClinched && !c.eliminated && (
        <Section className="border-t border-line pt-6">
          <Heading
            title="What your results mean"
            hint={ownGames.map((g, i) => `Week ${g.week}: ${opponents[i]}`).join(' · ')}
          />
          <ul className="divide-y divide-line">
            {analysis.buckets.map((bucket) => {
              const path = sim?.ownPaths[teamId]?.find((p) => p.results === bucket.results);
              const impossible = bucket.inCount === 0 && bucket.pointsCount === 0;
              const certain = bucket.outCount === 0 && bucket.pointsCount === 0;
              return (
                <li key={bucket.results} className="flex items-center gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold">{bucketLabel(bucket.results, opponents)}</p>
                    <p className="text-sm text-muted">{bucketMeaning(bucket)}</p>
                  </div>
                  <p
                    className={`shrink-0 text-xl font-extrabold tabular-nums ${
                      impossible ? 'text-bad' : certain ? 'text-in' : path && path.samples ? oddsTone(path.playoff) : ''
                    }`}
                  >
                    {impossible ? '0%' : certain ? '100%' : path && path.samples ? formatOdds(path.playoff) : '…'}
                  </p>
                </li>
              );
            })}
          </ul>
        </Section>
      )}

      {!c.playoffClinched && !c.eliminated && !seasonOver && (
        <Section className="border-t border-line pt-6">
          <Heading title="Your most likely way in" />
          {analysis.plan ? (
            <>
              <ol className="space-y-2">
                {playedOrder.map(({ step, game }) => (
                  <li key={step.gameId} className="flex items-start gap-2 text-sm">
                    <span className="mt-0.5 shrink-0 rounded bg-raised px-1.5 text-xs font-bold text-muted">
                      Wk {game.week}
                    </span>
                    <span>
                      {step.own ? (
                        sideTeam(game, step.side) === teamId ? (
                          <>
                            <b>You beat {teams[otherTeam(game, step.side)].name}</b>
                          </>
                        ) : (
                          <>
                            <b>You can lose to {teams[sideTeam(game, step.side)].name}</b>
                          </>
                        )
                      ) : (
                        <>
                          <b>{teams[sideTeam(game, step.side)].name}</b> beats {teams[otherTeam(game, step.side)].name}
                        </>
                      )}
                      {step.upset && <span className="text-muted"> (upset)</span>}
                    </span>
                  </li>
                ))}
              </ol>
              <p className="mt-3 text-sm text-muted">
                {!analysis.plan.needsPoints
                  ? 'These results are enough, with the other games going as in this scenario.'
                  : planRow && planRow.rank > PLAYOFF_SPOTS && planRow.onPoints
                    ? `Even then it comes down to total points. You’d need to make up about ${formatWhole(planRow.onPoints.gap)} points on ${teams[planRow.onPoints.rivalId].name} beyond what’s expected.`
                    : 'Even then it comes down to total points, so scoring matters as much as winning.'}
              </p>
              <button
                type="button"
                onClick={() => onTryScenario(analysis.plan!.picks)}
                className="mt-4 min-h-11 w-full rounded-full bg-accent px-4 text-sm font-bold text-page"
              >
                See it in the standings
              </button>
              {onBet && Object.keys(analysis.plan.picks).length > 0 && (
                <button
                  type="button"
                  data-bet-path
                  onClick={() => onBet(analysis.plan!.picks)}
                  className="mt-2 min-h-11 w-full rounded-full border border-accent px-4 text-sm font-bold text-accent"
                >
                  Bet this path as a parlay
                </button>
              )}
            </>
          ) : (
            <p className="text-sm">There’s no combination of results left that gets you in.</p>
          )}
        </Section>
      )}

      {analysis.total > 1 && !c.playoffClinched && !c.eliminated && !seasonOver && (
        <BracketList analysis={analysis} teams={teams} games={games} teamId={teamId} onTry={onTryScenario} onBet={onBet} />
      )}

      {analysis.plan && analysis.mustHappen.length > 0 && !c.playoffClinched && !c.eliminated && (
        <Section className="border-t border-line pt-6">
          <Heading title="Must happen" hint="You can’t get in without every one of these." />
          <ul className="space-y-1 text-sm">
            {analysis.mustHappen.map(({ gameId, side }) => {
              const game = byId.get(gameId)!;
              return (
                <li key={gameId}>
                  <b>{teams[sideTeam(game, side)].name}</b> beats {teams[otherTeam(game, side)].name}{' '}
                  <span className="text-muted">(Week {game.week})</span>
                </li>
              );
            })}
          </ul>
        </Section>
      )}

      {roots.length > 0 && !c.playoffClinched && !c.eliminated && (
        <Section className="border-t border-line pt-6">
          <Heading title="Who to root for" hint="The other games that move your odds the most." />
          <ul className="divide-y divide-line">
            {roots.map((r) => {
              const game = byId.get(r.gameId)!;
              return (
                <li key={r.gameId} className="py-2">
                  <p className="text-sm">
                    <b>{teams[sideTeam(game, r.rootFor)].name}</b> over {teams[otherTeam(game, r.rootFor)].name}
                  </p>
                  <p className="text-sm text-muted">
                    Week {game.week}. Your odds: {formatOdds(r.ifRight)} if they win, {formatOdds(r.ifWrong)} if not.
                  </p>
                </li>
              );
            })}
          </ul>
        </Section>
      )}

      {!seasonOver && !c.eliminated && outlook.rivals.length > 0 && (
        <Section className="border-t border-line pt-6">
          <Heading title="Tiebreaker check" hint="Total points settle tied records." />
          <p className="text-sm">
            {ahead.length === 0 ? (
              <span className="text-in">You have more points than every team that could finish with your record.</span>
            ) : (
              <>
                <b>
                  {ahead.length} of {outlook.rivals.length}
                </b>{' '}
                teams that could finish with your record have more points than you. The closest is{' '}
                <b>{teams[ahead[0].teamId].name}</b>, <b className="text-bad">{formatPoints(ahead[0].lead)} ahead</b>.
              </>
            )}
          </p>
        </Section>
      )}

      {odds && !c.playoffClinched && (
        <Section className="border-t border-line pt-6">
          <Heading title="If you miss the playoffs" />
          <p className="text-sm">
            You drop into the consolation bracket (seeds 7–12). Winning it pays <b>${PAYOUTS[7]}</b>. Finishing 12th
            means the <b>{PUNISHMENT.toLowerCase()}</b>.
          </p>
        </Section>
      )}
    </div>
  );
}
