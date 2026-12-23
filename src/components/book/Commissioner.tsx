'use client';

import { useMemo, useState } from 'react';
import type { Reply } from '../../hooks/useBook';
import { useCommish } from '../../hooks/useCommish';
import { describeBet, type BoardChanges, type BoardLine, type BookState, type Market } from '../../lib/book';
import { agoWords, shift, untilWords, type CommishData, type MoveRow } from '../../lib/commish';
import { quoteText } from '../../lib/prices';
import type { Game, TeamInfo } from '../../lib/types';
import { Segmented, type TeamLookup } from '../ui';
import { needsLines, WhatMoved, type Act } from './Account';
import { PostLines, Sheet, TakeDown } from './BetManager';
import { Pick } from './Filters';
import { Ledger } from './Ledger';
import { easternTime } from './parts';
import { Rosters } from './Rosters';
import { SettingsSheet } from './SettingsSheet';
import { Usage } from './Usage';
import { WeekTools } from './WeekTools';

type Section = 'post' | 'ledger' | 'rosters' | 'usage';

/** The commissioner's one workspace: post the lines and close the week, every bet, rosters, and who is using the site. */
export function Commissioner({
  state,
  teams,
  teamList,
  games,
  act,
  onPost,
  canPrice,
  changes,
  rosterAsOf,
  rosterSavedAt,
  onToast,
}: {
  state: BookState;
  teams: TeamLookup;
  teamList: readonly TeamInfo[];
  games: readonly Game[];
  act: Act;
  onPost: () => Promise<Reply>;
  canPrice: boolean;
  /** What a re-post would move, or null when nothing is up to compare with. */
  changes: BoardChanges | null;
  rosterAsOf: string | null;
  /** When rosters were last edited in the app. */
  rosterSavedAt: string | null;
  onToast: (message: string) => void;
}) {
  const [section, setSection] = useState<Section>('post');
  const [settings, setSettings] = useState(false);
  // One fetch feeds Post and All bets. Rosters and Usage ask for their own when opened.
  const commish = useCommish(act);

  return (
    <div className="space-y-4" data-commissioner>
      <div className="flex items-stretch gap-1">
        <div className="min-w-0 flex-1">
          <Segmented
            label="Commissioner sections"
            value={section}
            onChange={setSection}
            compact
            options={[
              { value: 'post', label: needsLines(state) ? 'Post •' : 'Post' },
              { value: 'ledger', label: 'All bets' },
              { value: 'rosters', label: 'Rosters' },
              { value: 'usage', label: 'Usage' },
            ]}
          />
        </div>
        <button
          type="button"
          data-settings-open
          aria-label="Settings"
          onClick={() => setSettings(true)}
          className="grid min-h-10 shrink-0 place-items-center border-b border-line px-3 text-muted hover:text-ink"
        >
          <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
            <circle cx="15" cy="7" r="2" />
            <circle cx="9" cy="17" r="2" />
          </svg>
        </button>
      </div>
      {commish.error && (section === 'post' || section === 'ledger') && (
        <p role="alert" className="text-sm font-semibold text-bad">
          {commish.error}
        </p>
      )}
      {section === 'post' && (
        <LinesDesk
          state={state}
          teams={teams}
          games={games}
          act={act}
          data={commish.data}
          onPost={async () => {
            const reply = await onPost();
            if (!reply.error) void commish.reload();
            return reply;
          }}
          canPrice={canPrice}
          changes={changes}
          rosterAsOf={rosterAsOf}
          rosterSavedAt={rosterSavedAt}
          onRosters={() => setSection('rosters')}
        />
      )}
      {section === 'ledger' && <Ledger data={commish.data} teams={teams} games={games} />}
      {section === 'rosters' && <Rosters act={act} teams={teams} teamList={teamList} onToast={onToast} />}
      {section === 'usage' && <Usage act={act} teams={teams} />}
      {settings && <SettingsSheet state={state} teams={teams} games={games} act={act} onClose={() => setSettings(false)} />}
    </div>
  );
}

const TWO_SIDED: readonly Market[] = ['moneyline', 'spread', 'total'];
const ANSWERS = ['yes', 'no', 'over', 'under'];

/** One entry per balanced line: a bet moves both sides of it, so only the bigger move is listed. */
function groupOf(r: MoveRow): string {
  if (r.gameId && TWO_SIDED.includes(r.market)) return `${r.market}:${r.gameId}`;
  if (!r.gameId && ANSWERS.includes(r.pick)) return `${r.market}::${r.line ?? ''}`;
  return r.key;
}

const points = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n * 100).toFixed(1)} pts`;

function MoveItem({ row, from, to, line, teams, games, week, note }: {
  row: MoveRow;
  from: { price: number; line: number | null };
  to: { price: number; line: number | null };
  line: BoardLine;
  teams: TeamLookup;
  games: readonly Game[];
  week: number;
  note?: string;
}) {
  const text = describeBet(line, week, games, (id) => teams[id]?.name ?? id);
  const moved = shift(from.price, to.price);
  return (
    <li className="flex items-start justify-between gap-3 border-t border-line py-2" data-move-row>
      <p className="min-w-0 text-sm">
        <span className="block font-bold leading-tight">{text.title}</span>
        <span className="block text-xs text-muted">{note ? `${text.detail} · ${note}` : text.detail}</span>
      </p>
      <p className="shrink-0 text-right text-sm tabular-nums">
        <span className="text-muted">{quoteText(row.market, from)} →</span> <b>{quoteText(row.market, to)}</b>
        <span className={`block text-xs ${moved > 0 ? 'text-bad' : 'text-in'}`}>{points(moved)}</span>
      </p>
    </li>
  );
}

/** The biggest moves on the board: from betting since the post, or from the last re-post. */
function Movers({ data, board, teams, games }: { data: CommishData; board: NonNullable<BookState['board']>; teams: TeamLookup; games: readonly Game[] }) {
  const [all, setAll] = useState(false);
  const [view, setView] = useState<'bets' | 'repost'>('bets');
  const byKey = useMemo(() => new Map(board.lines.map((l) => [l.key, l])), [board.lines]);
  const biggest = (rows: MoveRow[], size: (r: MoveRow) => number) => {
    const best = new Map<string, MoveRow>();
    for (const r of rows) {
      const seen = best.get(groupOf(r));
      if (!seen || size(r) > size(seen)) best.set(groupOf(r), r);
    }
    return [...best.values()].sort((a, b) => size(b) - size(a));
  };
  const betting = biggest(
    data.moves.rows.filter((r) => r.price !== r.open || r.line !== r.openLine),
    (r) => Math.abs(shift(r.open, r.price)),
  );
  const reposted = biggest(
    data.moves.rows.filter((r) => !r.isNew && r.prevOpen !== null && (r.open !== r.prevOpen || r.openLine !== r.prevLine)),
    (r) => Math.abs(shift(r.prevOpen as number, r.open)),
  );
  const rows = view === 'bets' ? betting : reposted;
  const items = rows.slice(0, all ? 60 : 6).flatMap((r) => {
    const line = byKey.get(r.key);
    if (!line) return [];
    return [
      <MoveItem
        key={`${view}:${r.key}`}
        row={r}
        line={line}
        teams={teams}
        games={games}
        week={board.week}
        from={view === 'bets' ? { price: r.open, line: r.openLine } : { price: r.prevOpen as number, line: r.prevLine }}
        to={view === 'bets' ? { price: r.price, line: r.line } : { price: r.open, line: r.openLine }}
        note={view === 'bets' && r.bets > 0 ? `${r.bets} ${r.bets === 1 ? 'bet' : 'bets'}` : undefined}
      />,
    ];
  });
  return (
    <div className="space-y-2" data-movers>
      <Pick<'bets' | 'repost'>
        label="Moves"
        value={view}
        onChange={(next) => {
          setView(next);
          setAll(false);
        }}
        options={[
          ['bets', `Moved by betting since the post · ${betting.length}`],
          ['repost', data.moves.hasPrev ? `Moved by the last re-post · ${reposted.length}` : 'Moved by the last re-post'],
        ]}
      />
      {view === 'bets' &&
        (items.length ? <ul>{items}</ul> : <p className="py-2 text-sm text-muted">Nothing has moved off its opening price.</p>)}
      {view === 'repost' &&
        (!data.moves.hasPrev ? (
          <p className="py-2 text-sm text-muted">This is the first board for the week, so there is nothing to compare with.</p>
        ) : items.length ? (
          <ul>{items}</ul>
        ) : (
          <p className="py-2 text-sm text-muted">The last re-post left every opening price where it was.</p>
        ))}
      {view === 'repost' && data.moves.hasPrev && (data.moves.added > 0 || data.moves.removed > 0) && (
        <p className="text-xs text-muted">
          {data.moves.added > 0 && `${data.moves.added} new ${data.moves.added === 1 ? 'line' : 'lines'}`}
          {data.moves.added > 0 && data.moves.removed > 0 && ' · '}
          {data.moves.removed > 0 && `${data.moves.removed} dropped`} since the previous board.
        </p>
      )}
      {rows.length > 6 && (
        <button type="button" onClick={() => setAll(!all)} className="min-h-10 rounded-full border border-line px-4 text-sm font-bold">
          {all ? 'Show fewer' : 'Show more'}
        </button>
      )}
    </div>
  );
}

/** How fresh the lines are, what needs a refresh, what has moved, and the button to post. */
function LinesDesk({
  state,
  teams,
  games,
  act,
  data,
  onPost,
  canPrice,
  changes,
  rosterAsOf,
  rosterSavedAt,
  onRosters,
}: {
  state: BookState;
  teams: TeamLookup;
  games: readonly Game[];
  act: Act;
  data: CommishData | null;
  onPost: () => Promise<Reply>;
  canPrice: boolean;
  changes: BoardChanges | null;
  rosterAsOf: string | null;
  rosterSavedAt: string | null;
  onRosters: () => void;
}) {
  const [stopping, setStopping] = useState(false);
  const board = state.board;
  const posted = board && !board.stale ? board : null;
  const nowMs = new Date(state.now).getTime();
  const risk = state.settings.risk;
  const held = (risk?.hold?.length ?? 0) + (risk?.holdGames?.length ?? 0);

  const reasons: Array<{ text: string; level: 'bad' | 'warn' }> = [];
  let headline = 'Fresh';
  let level: 'in' | 'warn' | 'bad' = 'in';
  if (!posted) {
    headline = needsLines(state) ? `No Week ${state.nextWeek} lines up` : 'No lines up';
    level = needsLines(state) ? 'bad' : 'warn';
    if (board?.stale) reasons.push({ text: 'A score or matchup changed after the last post, so those lines are down.', level: 'bad' });
  } else if (!posted.open) {
    headline = 'Betting is closed';
    level = 'warn';
  } else {
    const hours = (nowMs - new Date(posted.postedAt).getTime()) / 3_600_000;
    const savedAfter = rosterSavedAt !== null && new Date(rosterSavedAt) > new Date(posted.postedAt);
    const postedDay = new Date(posted.postedAt).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
    const readAfter = rosterAsOf !== null && rosterAsOf > postedDay;
    if (savedAfter || readAfter) reasons.push({ text: 'Rosters were updated after these lines went up.', level: 'warn' });
    if (changes && changes.count > 0) {
      reasons.push({ text: `${changes.count} ${changes.count === 1 ? 'line moves' : 'lines move'} if you re-post now.`, level: 'warn' });
    }
    if (hours >= 24) reasons.push({ text: `These lines are ${Math.round(hours)} hours old.`, level: 'warn' });
    if (reasons.length) {
      headline = 'Worth a refresh';
      level = 'warn';
    }
  }
  const dot = level === 'in' ? 'bg-in' : level === 'warn' ? 'bg-bye' : 'bg-bad';

  return (
    <div className="space-y-5" data-lines-desk>
      <div className="rounded-xl bg-card p-3" data-freshness>
        <p className="flex items-center gap-2 text-base font-extrabold">
          <span aria-hidden className={`size-3 shrink-0 rounded-full ${dot}`} />
          {headline}
        </p>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted">Posted</dt>
          <dd>{posted ? `${easternTime(posted.postedAt)} · ${agoWords(posted.postedAt, nowMs)}` : board ? `${easternTime(board.postedAt)} (down)` : 'Never'}</dd>
          {posted && (
            <>
              <dt className="text-muted">Closes</dt>
              <dd>
                {easternTime(posted.closesAt)} · {untilWords(posted.closesAt, nowMs)}
              </dd>
            </>
          )}
          <dt className="text-muted">Rosters</dt>
          <dd>
            {rosterAsOf ? `Read ${rosterAsOf}` : 'No roster read'}
            {rosterSavedAt && `, edited ${agoWords(rosterSavedAt, nowMs)}`}{' '}
            <button type="button" onClick={onRosters} className="font-semibold text-accent underline">
              Edit
            </button>
          </dd>
          {posted && (
            <>
              <dt className="text-muted">On the board</dt>
              <dd>{posted.lines.length} lines</dd>
            </>
          )}
        </dl>
        {reasons.length > 0 && (
          <ul className="mt-2 space-y-1 text-sm">
            {reasons.map((r) => (
              <li key={r.text} className={r.level === 'bad' ? 'font-semibold text-bad' : 'text-bye'}>
                {r.text}
              </li>
            ))}
          </ul>
        )}
      </div>

      <details data-week-chores>
        <summary className="min-h-10 cursor-pointer py-2 text-sm font-semibold">Final scores and close the week</summary>
        <div className="mt-2">
          <WeekTools act={act} games={games} teams={teams} />
        </div>
      </details>

      <div className="space-y-3">
        <PostLines state={state} onPost={onPost} canPrice={canPrice} rosterAsOf={rosterAsOf} />
        {board && (
          <button
            type="button"
            data-stop
            onClick={() => setStopping(true)}
            className={`min-h-11 w-full rounded-lg border border-bad px-4 text-sm font-bold text-bad ${held ? 'bg-bad-soft' : ''}`}
          >
            {held ? `Take lines down · ${held} held` : 'Take lines down'}
          </button>
        )}
        {changes && changes.count > 0 && posted && (
          <details open data-if-repost>
            <summary className="min-h-10 cursor-pointer py-2 text-sm font-semibold">
              If you re-post · {changes.count} {changes.count === 1 ? 'line moves' : 'lines move'}
            </summary>
            <WhatMoved changes={changes} />
          </details>
        )}
      </div>

      {stopping && (
        <Sheet id="stop" title="Take lines down" onClose={() => setStopping(false)}>
          <TakeDown state={state} teams={teams} games={games} act={act} />
        </Sheet>
      )}

      {posted && data ? (
        <Movers data={data} board={posted} teams={teams} games={games} />
      ) : posted ? (
        <p className="text-sm text-muted">Loading moves…</p>
      ) : null}
    </div>
  );
}
