export interface ReminderDefaults {
  /** Item with date + time: minutes before. */
  timedMinutesBefore: number;
  /** Item with date only: time of day (HH:MM) on that day. */
  untimedTime: string;
  /** Expense payment: days before, at paymentTime. */
  paymentDaysBefore: number;
  paymentTime: string;
}

export const DEFAULT_REMINDERS: ReminderDefaults = {
  timedMinutesBefore: 60,
  untimedTime: '09:00',
  paymentDaysBefore: 1,
  paymentTime: '09:00',
};

export const DEFAULT_QUIET_HOURS = { start: '22:00', end: '07:00' } as const;

export const TIMEZONE = 'Asia/Jerusalem';

/** Snooze options in minutes. 'tomorrow' = next day at the untimed default time. */
export const SNOOZE_OPTIONS = [5, 10, 15, 30, 60, 120, 240, 'tomorrow'] as const;
export type SnoozeOption = (typeof SNOOZE_OPTIONS)[number];

export const NOTIFICATION_KINDS = [
  'reminder',
  'material_change',
  'minor_change',
  'status_mark',
  'bin_request',
  'bin_empty_warning',
  'monthly_purge',
  'category_rename_request',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/** Consecutive changes to the same item within this window merge into one notification. */
export const CHANGE_COALESCE_SECONDS = 120;
