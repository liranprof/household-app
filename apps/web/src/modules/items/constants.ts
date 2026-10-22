import type { ItemKind } from '@shared/items.ts';
export * from '@shared/items.ts';

export const KIND_LABELS: Record<ItemKind, string> = {
  task: 'משימה',
  errand: 'סידור',
  shopping: 'קנייה',
  expense: 'הוצאה',
};

/** Label of the "done" mark per kind. */
export const DONE_LABELS: Record<ItemKind, string> = {
  task: 'בוצע',
  errand: 'בוצע',
  shopping: 'נקנה',
  expense: 'שולם',
};

export const STATUS_LABELS = { open: 'פתוח', done: 'הסתיים', cancelled: 'בוטל' } as const;

/** Which screen shows a kind, for "after add" navigation. */
export const KIND_ROUTES: Record<ItemKind, string> = {
  task: '/tasks?tab=task',
  errand: '/tasks?tab=errand',
  shopping: '/shopping',
  expense: '/finance',
};

export const HISTORY_FIELD_LABELS: Record<string, string> = {
  created: 'נוצר',
  title: 'כותרת',
  notes: 'הערות',
  due_at: 'תאריך יעד',
  assignees: 'אחריות',
  status: 'סטטוס',
  visibility: 'נראות',
  location: 'מיקום',
  recurrence: 'תדירות',
  kind: 'סוג',
  designator_id: 'ממנה',
  reminder: 'תזכורת',
  attachment: 'מסמך נוסף',
  attachment_removed: 'מסמך הוסר',
};

/** Columns fetched for any item list / screen. */
export const ITEM_SELECT =
  '*, shopping_details(*), expense_details(*), task_occurrences(*), expense_payments(*)';

export const QUEUE_OP_CREATE = 'item.create';
