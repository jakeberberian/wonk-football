import type { ReactNode } from 'react';
import type { SeedStatus } from '../lib/scenario';
import type { TeamInfo } from '../lib/types';

export type TeamLookup = Record<string, TeamInfo>;

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-2xl border border-line bg-card p-4 ${className}`}>{children}</section>;
}

export function Heading({ title, hint, action }: { title: string; hint?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-3 flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-lg font-bold leading-tight">{title}</h2>
        {hint && <p className="mt-0.5 text-sm text-muted">{hint}</p>}
      </div>
      {action}
    </div>
  );
}

const PILLS: Record<SeedStatus, [string, string]> = {
  bye: ['Bye', 'bg-bye-soft text-bye'],
  in: ['In', 'bg-in-soft text-in'],
  out: ['Out', 'bg-out-soft text-out'],
};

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
}: {
  label: string;
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex gap-1 rounded-xl bg-out-soft p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
          className={`min-h-9 flex-1 whitespace-nowrap rounded-lg px-3 text-sm font-semibold ${
            o.value === value ? 'bg-card text-ink shadow-sm' : 'text-muted'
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
      className="min-h-9 rounded-lg border border-line bg-card px-3 text-sm font-semibold disabled:opacity-40"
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
        className="min-h-11 w-full rounded-xl border border-line bg-card px-3 text-base font-semibold"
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
