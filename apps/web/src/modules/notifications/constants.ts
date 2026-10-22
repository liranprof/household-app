import type { SnoozeOption } from '@shared/notifications.ts';
export * from '@shared/notifications.ts';

export const SNOOZE_LABELS: Record<string, string> = {
  '5': '5 דקות',
  '10': '10 דקות',
  '15': '15 דקות',
  '30': '30 דקות',
  '60': 'שעה',
  '120': 'שעתיים',
  '240': '4 שעות',
  tomorrow: 'מחר',
};

export const snoozeLabel = (o: SnoozeOption) => SNOOZE_LABELS[String(o)];
