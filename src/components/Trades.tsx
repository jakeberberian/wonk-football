import { formatDate, formatPoints } from '../lib/format';
import { isGraded } from '../lib/leagueData';
import type { Trade, TradeSide } from '../lib/types';
import { Heading, Section, type TeamLookup } from './ui';

/** Green for a win, red for a loss, plain for even. The letter says it too. */
function gradeTone(grade: string): string {
  if (grade.startsWith('A') || grade === 'B+') return 'bg-in-soft text-in';
  if (grade === 'B') return 'bg-raised text-ink';
  return 'bg-bad-soft text-bad';
}

/** The grade to show: the take's, when it sets one, otherwise the computed grade. */
const shownGrade = (trade: Trade, side: TradeSide): string => trade.take?.grades?.[side.teamId] ?? side.grade!;

function verdict(trade: Trade, teams: TeamLookup): { headline: string; note: string | null } {
  const [first, second] = trade.sides;
  const ahead = first.edge!.total >= second.edge!.total ? first : second;
  const name = teams[ahead.teamId]?.name ?? 'One side';
  const even = trade.sides.every((s) => shownGrade(trade, s) === 'B');
  const clear = shownGrade(trade, ahead).startsWith('A');
  const headline =
    trade.status === 'vetoed'
      ? even
        ? 'Would have been an even trade'
        : `Would have favored ${name}`
      : even
        ? 'Even trade'
        : clear
          ? `${name} won this one`
          : `Slight edge to ${name}`;

  // Say so when the draft picks change the answer.
  const onPlayers = first.edge!.players >= second.edge!.players ? first : second;
  const gap = onPlayers.edge!.players;
  const picksMatter = gap >= 10 && (even || onPlayers !== ahead);
  const note = picksMatter
    ? `The draft picks matter here. On players alone, ${teams[onPlayers.teamId]?.name} is ahead by about ${Math.round(gap)} points this season.`
    : null;
  return { headline, note };
}

function Side({ side, grade, teams, vetoed }: { side: TradeSide; grade: string; teams: TeamLookup; vetoed: boolean }) {
  const graded = isGraded(side);
  const picks = side.receives.filter((r) => r.startsWith('Round '));
  return (
    <div className="rounded-xl bg-card p-3" data-side={side.teamId}>
      <div className="flex items-center gap-3">
        {graded && (
          <span
            aria-label={`Grade ${grade}`}
            className={`flex size-12 shrink-0 items-center justify-center rounded-lg text-xl font-extrabold ${gradeTone(grade)}`}
          >
            {grade}
          </span>
        )}
        <p className="min-w-0 break-words text-sm font-bold leading-tight">
          {teams[side.teamId]?.name}
          <span className="block text-xs font-normal text-muted">{vetoed ? 'would have received' : 'received'}</span>
        </p>
      </div>
      <ul className="mt-2">
        {graded
          ? side.players!.map((p) => (
              <li key={p.name} className="flex items-start justify-between gap-3 border-t border-line py-1.5">
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">{p.name}</span>
                  <span className="block text-xs text-muted">
                    {p.pos}
                    {p.ppg === null ? '' : ` · ${p.ppg.toFixed(1)} a game`}
                  </span>
                  {p.note && <span className="block text-xs text-bye">{p.note}</span>}
                </span>
                <span className="shrink-0 text-right tabular-nums">
                  <span className="block text-sm font-bold">{p.sinceGames ? formatPoints(p.sincePoints) : '–'}</span>
                  <span className="block text-xs text-muted">
                    {p.sinceGames} {p.sinceGames === 1 ? 'game' : 'games'} since
                  </span>
                </span>
              </li>
            ))
          : side.receives
              .filter((r) => !r.startsWith('Round '))
              .map((r) => (
                <li key={r} className="border-t border-line py-1.5 text-sm">
                  {r}
                </li>
              ))}
        {picks.map((pick) => (
          <li key={pick} className="border-t border-line py-1.5 text-sm text-muted">
            {pick}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Trades({ trades, teams }: { trades: readonly Trade[]; teams: TeamLookup }) {
  const sorted = [...trades].sort((a, b) => b.date.localeCompare(a.date));
  const through = Math.max(0, ...trades.flatMap((t) => t.sides.map((s) => s.throughWeek ?? 0)));
  return (
    <Section>
      <Heading
        title="Trade grades"
        hint={through ? `Based on box scores through Week ${through}. Grades can change as the season goes on.` : undefined}
      />
      {!sorted.length && <p className="text-sm text-muted">No trades yet.</p>}
      <ul>
        {sorted.map((trade) => {
          const graded = trade.sides.length === 2 && trade.sides.every(isGraded);
          const result = graded ? (trade.take ? { headline: trade.take.headline, note: null } : verdict(trade, teams)) : null;
          return (
            <li key={trade.id} data-trade={trade.id} className="border-t border-line py-5">
              <p className="flex items-center gap-2 text-xs text-muted">
                {formatDate(trade.date)}
                {trade.status === 'vetoed' && (
                  <span className="rounded-full bg-bad-soft px-2 py-0.5 font-bold text-bad">Vetoed</span>
                )}
              </p>
              <p className="mt-1 text-base font-bold">{result ? result.headline : 'Not graded yet'}</p>
              {result?.note && <p className="mt-0.5 text-sm text-muted">{result.note}</p>}
              {graded &&
                trade.take?.body.map((paragraph) => (
                  <p key={paragraph} className="mt-2 text-sm leading-relaxed text-muted">
                    {paragraph}
                  </p>
                ))}
              <div className="mt-3 grid items-start gap-2 sm:grid-cols-2">
                {trade.sides.map((side) => (
                  <Side
                    key={side.teamId}
                    side={side}
                    grade={graded ? shownGrade(trade, side) : ''}
                    teams={teams}
                    vetoed={trade.status === 'vetoed'}
                  />
                ))}
              </div>
              {graded && trade.take?.curve && <p className="mt-2 text-xs text-muted">{trade.take.curve}</p>}
            </li>
          );
        })}
      </ul>
      <details className="border-t border-line pt-2">
        <summary className="min-h-10 py-2 text-sm font-semibold text-muted">How grades work</summary>
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
          <li>Players are scored from NFL box scores using this league’s scoring.</li>
          <li>Each player’s rating leans on recent games, with some weight on last season.</li>
          <li>A player is worth how far he rates above a typical free replacement, adjusted for recent missed games.</li>
          <li>Players count for the weeks left this season when the trade was made.</li>
          <li>Draft picks count for a full season next year, at half value. The half is a judgment call.</li>
          <li>A B means the sides are within 10 expected points. An A- or better means a win by 25 or more. A+ is 60 or more, and a loss by 80 or more is an F.</li>
          <li>Grades don’t know either roster’s needs or any injury news. The written takes add lineups and usage: snap share, target share, aDOT (average depth of target), air yards and touches inside the 10.</li>
        </ul>
      </details>
    </Section>
  );
}
