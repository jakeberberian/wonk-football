import { formatRecord } from '../lib/format';
import { meetings, type TeamForm } from '../lib/scouting';
import type { Game } from '../lib/types';
import type { TeamLookup } from './ui';

const one = (n: number) => n.toFixed(1);

/** Tap-open stat line for a matchup whose two teams are set. */
export function Scouting({
  title,
  a,
  b,
  forms,
  games,
  teams,
}: {
  title: string;
  a: { teamId: string; seed: number };
  b: { teamId: string; seed: number };
  forms: Record<string, TeamForm>;
  games: readonly Game[];
  teams: TeamLookup;
}) {
  const fa = forms[a.teamId];
  const fb = forms[b.teamId];
  if (!fa || !fb) return null;
  const name = (id: string) => teams[id]?.name ?? id;
  const met = meetings(a.teamId, b.teamId, games);

  /** Which side is ahead on a row, so the better number can stand out. */
  const rows: Array<{ label: string; left: string; right: string; lead: -1 | 0 | 1 }> = [
    {
      label: 'Record',
      left: formatRecord(fa.wins, fa.losses, fa.ties),
      right: formatRecord(fb.wins, fb.losses, fb.ties),
      lead: Math.sign(fa.wins + fa.ties / 2 - (fb.wins + fb.ties / 2)) as -1 | 0 | 1,
    },
    { label: 'Points a game', left: one(fa.scored), right: one(fb.scored), lead: Math.sign(fa.scored - fb.scored) as -1 | 0 | 1 },
    {
      label: 'Last 5 weeks',
      left: fa.last5 === null ? '–' : one(fa.last5),
      right: fb.last5 === null ? '–' : one(fb.last5),
      lead: Math.sign((fa.last5 ?? 0) - (fb.last5 ?? 0)) as -1 | 0 | 1,
    },
    {
      label: 'Allowed a game',
      left: one(fa.allowed),
      right: one(fb.allowed),
      lead: Math.sign(fb.allowed - fa.allowed) as -1 | 0 | 1,
    },
    {
      label: 'Beats the league',
      left: `${fa.allPlayWins}-${fa.allPlayLosses}`,
      right: `${fb.allPlayWins}-${fb.allPlayLosses}`,
      lead: Math.sign(fa.allPlayWins - fa.allPlayLosses - (fb.allPlayWins - fb.allPlayLosses)) as -1 | 0 | 1,
    },
  ];
  const tone = (side: -1 | 1, lead: -1 | 0 | 1) => (lead === side ? 'font-bold text-in' : 'text-ink');

  return (
    <details className="group overflow-hidden rounded-xl bg-card ring-1 ring-line">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-3 text-sm font-semibold">
        <span className="min-w-0">
          <span className="block text-xs font-normal text-muted">{title}</span>
          <span className="block truncate">
            {name(a.teamId)} vs {name(b.teamId)}
          </span>
        </span>
        <span aria-hidden="true" className="shrink-0 text-muted transition-transform group-open:rotate-180">
          ▾
        </span>
      </summary>
      <div className="px-3 pb-3">
        <table className="w-full text-xs tabular-nums">
          <caption className="sr-only">
            {name(a.teamId)} against {name(b.teamId)}
          </caption>
          <thead>
            <tr className="text-muted">
              <th className="w-1/3 py-1 text-left font-semibold">
                <span className="line-clamp-2 leading-tight">
                  {a.seed} {name(a.teamId)}
                </span>
              </th>
              <th className="w-1/3 py-1" />
              <th className="w-1/3 py-1 text-right font-semibold">
                <span className="line-clamp-2 leading-tight">
                  {b.seed} {name(b.teamId)}
                </span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label} className="border-t border-line">
                <td className={`py-1 text-left ${tone(1, r.lead)}`}>{r.left}</td>
                <td className="py-1 text-center text-muted">{r.label}</td>
                <td className={`py-1 text-right ${tone(-1, r.lead)}`}>{r.right}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-muted">
          {met.length === 0
            ? 'They didn’t play each other this season.'
            : met
                .map((m) => {
                  const winner = m.scoreA === m.scoreB ? null : m.scoreA > m.scoreB ? a.teamId : b.teamId;
                  const hi = Math.max(m.scoreA, m.scoreB);
                  const lo = Math.min(m.scoreA, m.scoreB);
                  return winner
                    ? `Week ${m.week}: ${name(winner)} won ${hi.toFixed(1)}–${lo.toFixed(1)}`
                    : `Week ${m.week}: tied at ${hi.toFixed(1)}`;
                })
                .join('. ') + '.'}
        </p>
      </div>
    </details>
  );
}
