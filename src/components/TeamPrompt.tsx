import type { TeamInfo } from '../lib/types';
import { Heading, Section } from './ui';

/** Shown to anyone who hasn't said which team is theirs yet. */
export function TeamPrompt({
  teamList,
  onChoose,
  onSkip,
  onGuest,
}: {
  teamList: readonly TeamInfo[];
  onChoose: (id: string) => void;
  onSkip: () => void;
  /** For people outside the league who only want to see the odds. */
  onGuest?: () => void;
}) {
  return (
    <div data-team-prompt>
    <Section className="mx-auto max-w-2xl">
      <Heading
        title="Which team is yours?"
        hint="Pick once. This device remembers it. It sets up My Path and your Sportsbook name."
        action={
          <button type="button" onClick={onSkip} className="min-h-10 shrink-0 rounded-full bg-raised px-4 text-sm font-semibold">
            Skip for now
          </button>
        }
      />
      {onGuest && (
        <button
          type="button"
          data-guest-enter
          onClick={onGuest}
          className="mb-3 min-h-11 w-full rounded-lg bg-card px-4 text-left text-sm"
        >
          <b className="block">Not in the league?</b>
          <span className="text-muted">Look at the odds as a guest. No betting.</span>
        </button>
      )}
      <ul className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
        {teamList.map((t) => (
          <li key={t.id} className="border-t border-line">
            <button
              type="button"
              onClick={() => onChoose(t.id)}
              className="min-h-14 w-full px-2 py-2 text-left hover:bg-card"
            >
              <b className="block text-sm">{t.manager}</b>
              <span className="text-xs text-muted">{t.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </Section>
    </div>
  );
}
