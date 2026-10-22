export const CALENDAR_VIEWS = [
  { key: 'month', label: 'חודש' },
  { key: 'week', label: 'שבוע' },
  { key: 'day', label: 'יום' },
  { key: 'list', label: 'רשימה' },
] as const;
export type CalendarView = (typeof CALENDAR_VIEWS)[number]['key'];

export const CALENDAR_TOGGLES = {
  showDone: 'calendar.showDone',
  hideExpenses: 'calendar.hideExpenses',
  countBoth: 'calendar.countBoth',
  countNone: 'calendar.countNone',
} as const;

/** The calendar can't page back before this many months. */
export const CALENDAR_BACK_MONTHS = 12;

export const WEEKDAYS = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];

/** Phones default to the list view, desktops to the month view. */
export const DESKTOP_MIN_WIDTH = 900;
