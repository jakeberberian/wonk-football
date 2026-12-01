import type { ReactNode } from 'react';
import type { SeedStatus } from '../lib/scenario';
import type { TeamInfo } from '../lib/types';

export type TeamLookup = Record<string, TeamInfo>;

/** A flat block of the page. Spacing and headings separate sections, not boxes. */
export function Section({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={className}>{children}</section>;
}

/** The small badge that says two things are playing each other. */
export function Versus({ className = '' }: { className?: string }) {
  return (
    <span
      className={`inline-flex size-8 shrink-0 items-center justify-center rounded-full border border-faint bg-raised text-xs font-extrabold text-ink ${className}`}
    >
      VS
    </span>
  );
}

export function Heading({ title, hint, action }: { title: string; hint?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-3 flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-xl font-bold leading-tight tracking-tight">{title}</h2>
        {hint && <p className="mt-0.5 text-sm text-muted">{hint}</p>}
      </div>
      {action}
    </div>
  );
}

const PILLS: Record<SeedStatus, [string, string]> = {
  bye: ['Bye', 'bg-bye-soft text-bye'],
  in: ['In', 'bg-in-soft text-in'],
  out: ['Out', 'bg-bad-soft text-bad'],
};

/** Green for likely, red for unlikely, plain in between. */
export const oddsTone = (p: number): string => (p >= 0.7 ? 'text-in' : p <= 0.3 ? 'text-bad' : '');

export function StatusPill({ status }: { status: SeedStatus }) {
  const [label, tone] = PILLS[status];
  return <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ${tone}`}>{label}</span>;
}

/** A row of mutually exclusive choices. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  compact = false,
}: {
  label: string;
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T;
  onChange: (next: T) => void;
  /** Tighter sides, for five choices on a phone. */
  compact?: boolean;
}) {
  return (
    <div role="group" aria-label={label} className="flex border-b border-line">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
          className={`-mb-px min-h-10 flex-auto whitespace-nowrap border-b-2 text-sm font-semibold ${compact ? 'px-0.5 sm:px-3' : 'basis-0 px-3'} ${
            o.value === value ? 'border-accent text-ink' : 'border-transparent text-muted hover:text-ink'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function QuietButton({
  children,
  onClick,
  disabled,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="min-h-9 rounded-full bg-raised px-4 text-sm font-semibold disabled:opacity-40"
    >
      {children}
    </button>
  );
}

export function TeamSelect({
  teams,
  value,
  onChange,
}: {
  teams: readonly TeamInfo[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <label className="block">
      <span className="sr-only">Team</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="min-h-11 w-full rounded-lg border border-line bg-card px-3 text-base font-semibold"
      >
        {teams.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name} ({t.manager})
          </option>
        ))}
      </select>
    </label>
  );
}
