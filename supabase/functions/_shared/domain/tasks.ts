export const RECURRENCE_FREQS = ['daily', 'weekly', 'monthly', 'yearly'] as const;
export type RecurrenceFreq = (typeof RECURRENCE_FREQS)[number];

export const OCCURRENCE_STATUSES = ['open', 'done', 'skipped', 'cancelled'] as const;
export type OccurrenceStatus = (typeof OCCURRENCE_STATUSES)[number];

/** Endless recurrences are always expanded this many months ahead (nightly job adds the next one). */
export const ENDLESS_HORIZON_MONTHS = 12;

export interface Recurrence {
  freq: RecurrenceFreq;
  interval: number;
  /** One of count / until / endless must be set. */
  count?: number | null;
  until?: string | null;
  endless?: boolean;
}
