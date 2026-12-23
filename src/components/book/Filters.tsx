'use client';

import { useState, type ReactNode } from 'react';

/** One labelled dropdown. Every filter and every "group by" in the commissioner tab is one of these. */
export function Pick<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (next: T) => void;
  options: ReadonlyArray<readonly [T, string]>;
}) {
  return (
    <label className="block min-w-0 text-xs font-semibold text-muted">
      {label}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        className="mt-1 min-h-10 w-full rounded-lg border border-faint/50 bg-page px-2 text-sm font-normal text-ink"
      >
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Pickers laid out two across. */
export function PickGrid({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-x-3 gap-y-2">{children}</div>;
}

/**
 * Search, then one Filters button that opens the pickers. Closed, it says what is applied and offers to clear it.
 * `active` counts the filters that are on; `summary` is those filters in words.
 */
export function FilterBar({
  search,
  onSearch,
  placeholder,
  active,
  summary,
  onClear,
  children,
}: {
  search: string;
  onSearch: (next: string) => void;
  placeholder: string;
  active: number;
  summary: string;
  onClear: () => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-2" data-filter-bar>
      <div className="flex gap-2">
        <input
          type="search"
          aria-label="Search"
          placeholder={placeholder}
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          className="min-h-10 min-w-0 flex-1 rounded-lg border border-faint/50 bg-page px-3 text-sm"
        />
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className={`min-h-10 shrink-0 rounded-lg px-3 text-sm font-bold ${active > 0 ? 'bg-accent text-page' : 'bg-raised'}`}
        >
          Filters{active > 0 ? ` · ${active}` : ''}
        </button>
      </div>
      {open && <PickGrid>{children}</PickGrid>}
      {active > 0 && (
        <p className="flex items-start justify-between gap-3 text-sm">
          <span className="min-w-0 text-muted">{summary}</span>
          <button type="button" onClick={onClear} className="min-h-9 shrink-0 font-semibold text-accent">
            Clear
          </button>
        </p>
      )}
    </div>
  );
}
