'use client';

import { useState, type ReactNode } from 'react';
import { riskLimits } from '../../lib/bookmaker';
import type { BookState } from '../../lib/book';
import type { Game } from '../../lib/types';
import type { TeamLookup } from '../ui';
import { People, type Act } from './Account';
import { BoostSetup, FreeParlaySetup, LineRules, Sheet, StakeLimits } from './BetManager';
import { RiskStatus } from './RiskStatus';

/** The things you change now and then: people, the book's switches, limits, and the weekly offers. One open at a time. */
export function SettingsSheet({
  state,
  teams,
  games,
  act,
  onClose,
}: {
  state: BookState;
  teams: TeamLookup;
  games: readonly Game[];
  act: Act;
  onClose: () => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const name = (id: string) => teams[id]?.name ?? id;
  const sections: Array<{ id: string; title: string; body: ReactNode }> = [
    { id: 'people', title: 'People and PINs', body: <People teams={teams} act={act} me={state.me?.teamId ?? ''} state={state} /> },
    { id: 'protect', title: 'Protect the book', body: <LineRules state={state} act={act} /> },
    { id: 'limits', title: 'Bet limits', body: <StakeLimits state={state} /> },
    { id: 'free', title: 'Free parlay', body: <FreeParlaySetup state={state} act={act} /> },
    { id: 'boost', title: 'Weekly boost', body: <BoostSetup state={state} act={act} /> },
    {
      id: 'risk',
      title: 'Risk right now',
      body: <RiskStatus board={state.board?.lines ?? []} limits={riskLimits(state.settings)} games={games} name={name} held={state.settings.risk?.hold ?? []} />,
    },
  ];
  return (
    <Sheet id="settings" title="Settings" onClose={onClose}>
      <div data-settings>
        {sections.map((s) => (
          <section key={s.id} className="border-t border-line" data-setting={s.id}>
            <h3>
              <button
                type="button"
                aria-expanded={open === s.id}
                onClick={() => setOpen(open === s.id ? null : s.id)}
                className="flex min-h-12 w-full items-center justify-between gap-3 text-left text-base font-bold"
              >
                {s.title}
                <span aria-hidden className="text-lg text-muted">
                  {open === s.id ? '−' : '+'}
                </span>
              </button>
            </h3>
            {open === s.id && <div className="pb-4">{s.body}</div>}
          </section>
        ))}
      </div>
    </Sheet>
  );
}
