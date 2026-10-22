import type { RecurrenceFreq, OccurrenceStatus } from '@shared/tasks.ts';
export * from '@shared/tasks.ts';

export const FREQ_LABELS: Record<RecurrenceFreq, string> = {
  daily: 'יום',
  weekly: 'שבוע',
  monthly: 'חודש',
  yearly: 'שנה',
};

export const OCCURRENCE_LABELS: Record<OccurrenceStatus, string> = {
  open: 'פתוח',
  done: 'בוצע',
  skipped: 'דולג',
  cancelled: 'בוטל',
};

export const TASK_TABS = [
  { kind: 'task', label: 'משימות' },
  { kind: 'errand', label: 'סידורים' },
] as const;
