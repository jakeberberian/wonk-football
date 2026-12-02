/**
 * Whole-number percentages. Only a mathematically certain result may read 100%
 * or 0%. A simulated near-certainty shows as ">99%" or "<1%".
 */
export function formatOdds(p: number, certain = false, impossible = false): string {
  if (certain) return '100%';
  if (impossible) return '0%';
  if (p > 0.99) return '>99%';
  if (p < 0.01) return '<1%';
  return `${Math.round(p * 100)}%`;
}

/** Win chance in a single game. Never rounds to a sure thing. */
export function formatChance(p: number): string {
  return `${Math.min(99, Math.max(1, Math.round(p * 100)))}%`;
}

/** How likely a whole run of picks is, as a percent, with the odds against it once it is long. */
export function formatPath(p: number): string {
  if (p >= 0.1) return `${Math.round(p * 100)}%`;
  if (p >= 0.01) return `${(p * 100).toFixed(1)}%`;
  if (p <= 0) return '0%';
  return `1 in ${Math.round(1 / p).toLocaleString('en-US')}`;
}

export function formatRecord(wins: number, losses: number, ties = 0): string {
  return ties ? `${wins}-${losses}-${ties}` : `${wins}-${losses}`;
}

export const formatPoints = (value: number): string =>
  value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const formatWhole = (value: number): string => Math.round(value).toLocaleString('en-US');

export const formatMoney = (value: number): string => `$${value.toFixed(value >= 10 || value === 0 ? 0 : 2)}`;

export function ordinal(n: number): string {
  const rest = n % 100;
  if (rest >= 11 && rest <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
}

export function formatDate(iso: string): string {
  const date = new Date(`${iso}T12:00:00Z`);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}
