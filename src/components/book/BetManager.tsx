'use client';

import { useState } from 'react';
import type { Reply } from '../../hooks/useBook';
import type { BoardChanges, BookState } from '../../lib/book';
import type { Game } from '../../lib/types';
import { Segmented, type TeamLookup } from '../ui';
import { BetFact, Liabilities, needsLines, OddsHistory, People, PRIMARY, WhatMoved, type Act } from './Account';
import { Bookmaker } from './Bookmaker';

type Section = 'overview' | 'post' | 'liability' | 'odds' | 'bets' | 'people';

/** The commissioner's workspace: post lines, watch liabilities and odds, see every bet, manage people. */
export function BetManager({
  state,
  teams,
  games,
  act,
  onPost,
  canPrice,
  changes,
}: {
  state: BookState;
  teams: TeamLookup;
  games: readonly Game[];
  act: Act;
  onPost: () => Promise<Reply>;
  canPrice: boolean;
  /** What a re-post would move, or null when nothing is up to compare with. */
  changes: BoardChanges | null;
}) {
  // With no lines up yet, start where the work is, and stay there after posting.
  const [section, setChosen] = useState<Section>(() => (needsLines(state) ? 'post' : 'overview'));

  return (
    <div className="space-y-4" data-bet-manager>
      <Segmented
        label="Bet Manager sections"
        value={section}
        onChange={setChosen}
        compact
        options={[
          { value: 'overview', label: 'Overview' },
          { value: 'post', label: needsLines(state) ? 'Post •' : 'Post' },
          { value: 'liability', label: 'Liability' },
          { value: 'odds', label: 'Odds' },
          { value: 'bets', label: 'Bets' },
          { value: 'people', label: 'People' },
        ]}
      />
      {section === 'overview' && <Bookmaker state={state} games={games} teams={teams} act={act} />}
      {section === 'post' && <PostLines state={state} onPost={onPost} canPrice={canPrice} changes={changes} />}
      {section === 'liability' && (
        <div className="space-y-3" data-liability-section>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <button
              type="button"
              aria-pressed={state.settings.cashout?.enabled !== false}
              data-cashout-switch
              onClick={() => void act('cashoutset', { enabled: state.settings.cashout?.enabled === false })}
              className="min-h-10 rounded-full border border-line px-4 text-sm font-bold"
            >
              Cash out: {state.settings.cashout?.enabled === false ? 'off' : 'on'}
            </button>
            <button
              type="button"
              aria-pressed={state.settings.risk?.enabled !== false}
              data-risk-switch
              onClick={() => void act('riskset', { enabled: state.settings.risk?.enabled === false })}
              className="min-h-10 rounded-full border border-line px-4 text-sm font-bold"
            >
              Risk rules: {state.settings.risk?.enabled === false ? 'off' : 'on'}
            </button>
            <span className="text-xs text-muted">
              Risk rules shorten, cap and take down lines on their own when too much money piles up on one side.
              Bettors can sell weekly bets back for 20% off. Turn on “buying back” under a season-long line to get out
              from under it.
            </span>
          </div>
          <Liabilities
            teams={teams}
            games={games}
            act={act}
            board={state.board?.lines ?? []}
            bought={state.settings.cashout?.futures ?? []}
            held={state.settings.risk?.hold ?? []}
          />
        </div>
      )}
      {section === 'odds' && <OddsHistory teams={teams} games={games} act={act} />}
      {section === 'bets' && <BetFact act={act} />}
      {section === 'people' && <People teams={teams} act={act} me={state.me?.teamId ?? ''} />}
    </div>
  );
}

function PostLines({
  state,
  onPost,
  canPrice,
  changes,
}: {
  state: BookState;
  onPost: () => Promise<Reply>;
  canPrice: boolean;
  changes: BoardChanges | null;
}) {
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const week = state.nextWeek;
  const beforeCutoff = state.nextClosesAt !== null && new Date(state.now) < new Date(state.nextClosesAt);
  const current = state.board !== null && !state.board.stale && state.board.week === week;

  const post = async () => {
    setBusy(true);
    const reply = await onPost();
    setBusy(false);
    setMessage(reply.error ? { text: reply.error, bad: true } : { text: `Week ${week} lines are up.`, bad: false });
  };

  if (week === null || !beforeCutoff) {
    return (
      <p className="text-sm text-muted">
        {week === null
          ? 'No games are waiting. Enter the next matchups to open another week.'
          : `Week ${week} has closed. Post again once its final scores are in.`}
      </p>
    );
  }
  return (
    <div className="space-y-3" data-post-section>
      {current && changes && <WhatMoved changes={changes} />}
      <button type="button" onClick={post} disabled={busy || !canPrice} className={PRIMARY}>
        {busy
          ? 'Posting…'
          : !canPrice
            ? 'Working out prices…'
            : current
              ? `Re-post Week ${week} at today’s prices`
              : `Post Week ${week} lines`}
      </button>
      <p className="text-sm text-muted">
        Enter all of the last week’s final scores first, and wait a minute for the site to pick them up. Bets already
        placed keep their price.
      </p>
      {message && (
        <p role="status" className={`text-sm font-semibold ${message.bad ? 'text-bad' : 'text-in'}`}>
          {message.text}
        </p>
      )}
    </div>
  );
}
