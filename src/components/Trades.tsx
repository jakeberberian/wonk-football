import { formatDate } from '../lib/format';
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

/** A short headline for a trade that has no written take. */
function headline(trade: Trade, teams: TeamLookup): string {
  const [first, second] = trade.sides;
  const ahead = first.edge!.total >= second.edge!.total ? first : second;
  const name = teams[ahead.teamId]?.name ?? 'One side';
  const even = trade.sides.every((s) => shownGrade(trade, s) === 'B');
  const clear = shownGrade(trade, ahead).startsWith('A');
  if (trade.status === 'vetoed') return even ? 'Would have been an even trade' : `Would have favored ${name}`;
  return even ? 'Even trade' : clear ? `${name} won this one` : `Slight edge to ${name}`;
}

function GradeChip({ grade, size = 'sm' }: { grade: string; size?: 'sm' | 'lg' }) {
  return (
    <span
      aria-label={`Grade ${grade}`}
      className={`inline-flex shrink-0 items-center justify-center rounded-md font-extrabold ${gradeTone(grade)} ${
        size === 'lg' ? 'size-11 text-lg' : 'min-w-8 px-1.5 py-0.5 text-sm'
      }`}
    >
      {grade}
    </span>
  );
}

function Side({ side, grade, teams, vetoed }: { side: TradeSide; grade: string; teams: TeamLookup; vetoed: boolean }) {
  const graded = isGraded(side);
  const picks = side.receives.filter((r) => r.startsWith('Round '));
  return (
    <div className="rounded-xl bg-raised/50 p-3" data-side={side.teamId}>
      <div className="flex items-center gap-3">
        {graded && <GradeChip grade={grade} size="lg" />}
        <p className="min-w-0 break-words text-sm font-bold leading-tight">
          {teams[side.teamId]?.name}
          <span className="block text-xs font-normal text-muted">{vetoed ? 'would have received' : 'received'}</span>
        </p>
      </div>
      <ul className="mt-2">
        {graded
          ? side.players!.map((p) => {
              const since = p.sinceGames ? p.sincePoints / p.sinceGames : null;
              return (
                <li key={p.name} className="flex items-start justify-between gap-3 border-t border-line py-1.5">
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold">{p.name}</span>
                    <span className="block text-xs text-muted">
                      {p.pos}
                      {p.ppg === null ? '' : ` · ${p.ppg.toFixed(1)} a game this season`}
                    </span>
                    {p.note && <span className="block text-xs text-bye">{p.note}</span>}
                  </span>
                  {since !== null && (
                    <span className="shrink-0 text-right tabular-nums">
                      <span className="block text-sm font-bold">{since.toFixed(1)}</span>
                      <span className="block text-xs text-muted">a game since</span>
                    </span>
                  )}
                </li>
              );
            })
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

function TradeCard({ trade, teams }: { trade: Trade; teams: TeamLookup }) {
  const graded = trade.sides.length === 2 && trade.sides.every(isGraded);
  const title = graded ? (trade.take ? trade.take.headline : headline(trade, teams)) : 'Not graded yet';
  return (
    <li data-trade={trade.id}>
      <details className="group overflow-hidden rounded-xl bg-card ring-1 ring-line">
        <summary className="flex cursor-pointer list-none items-start gap-3 p-3">
          <span className="min-w-0 flex-1">
            <span className="block text-xs text-muted">
              {formatDate(trade.date)}
              {trade.status === 'vetoed' && (
                <span className="ml-2 rounded-full bg-bad-soft px-2 py-0.5 font-bold text-bad">Vetoed</span>
              )}
            </span>
            <span className="mt-0.5 block text-base font-bold leading-snug">{title}</span>
            {graded && (
              <span className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5">
                {trade.sides.map((side) => (
                  <span key={side.teamId} className="flex items-center gap-1.5 text-sm">
                    <GradeChip grade={shownGrade(trade, side)} />
                    <span className="min-w-0 truncate">{teams[side.teamId]?.name}</span>
                  </span>
                ))}
              </span>
            )}
          </span>
          <span aria-hidden="true" className="mt-1 shrink-0 text-muted transition-transform group-open:rotate-180">
            ▾
          </span>
        </summary>
        <div className="border-t border-line p-3">
          {graded &&
            trade.take?.body.map((paragraph) => (
              <p key={paragraph} className="mb-2 text-sm leading-relaxed text-muted">
                {paragraph}
              </p>
            ))}
          <div className="mt-2 grid items-start gap-2 sm:grid-cols-2">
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
        </div>
      </details>
    </li>
  );
}

export function Trades({ trades, teams }: { trades: readonly Trade[]; teams: TeamLookup }) {
  const sorted = [...trades].sort((a, b) => b.date.localeCompare(a.date));
  const done = sorted.filter((t) => t.status !== 'vetoed');
  const vetoed = sorted.filter((t) => t.status === 'vetoed');
  const through = Math.max(0, ...trades.flatMap((t) => t.sides.map((s) => s.throughWeek ?? 0)));
  return (
    <Section>
      <Heading
        title="Trade grades"
        hint={through ? `How each trade has worked out through Week ${through}. Tap one to see the details.` : undefined}
      />
      {!sorted.length && <p className="text-sm text-muted">No trades yet.</p>}
      {done.length > 0 && (
        <>
          <h3 className="mb-2 text-sm font-semibold text-muted">Completed</h3>
          <ul className="space-y-2">
            {done.map((trade) => (
              <TradeCard key={trade.id} trade={trade} teams={teams} />
            ))}
          </ul>
        </>
      )}
      {vetoed.length > 0 && (
        <>
          <h3 className="mb-2 mt-6 text-sm font-semibold text-muted">Vetoed</h3>
          <ul className="space-y-2">
            {vetoed.map((trade) => (
              <TradeCard key={trade.id} trade={trade} teams={teams} />
            ))}
          </ul>
        </>
      )}
      <details className="mt-6 border-t border-line pt-2">
        <summary className="min-h-10 cursor-pointer py-2 text-sm font-semibold text-muted">How grades work</summary>
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
          <li>Each player is judged by how much better he is than a free agent you could pick up, using this league’s scoring.</li>
          <li>Only the weeks left when the trade happened count. Draft picks count at half value for next season.</li>
          <li>B means about even, A- or better a clear win, and C+ or lower a clear loss.</li>
          <li>Grades don’t know about injuries or what each roster needed. The written take covers that.</li>
        </ul>
      </details>
    </Section>
  );
}
