export * from '@shared/shopping.ts';

export const SHOPPING_SNAPSHOT_KEY = 'shopping.open-list';
export const QUEUE_OP_MARK_BOUGHT = 'shopping.mark-bought';

export const SHOPPING_TABS = [
  { key: 'list', label: 'רשימה' },
  { key: 'catalog', label: 'בחירה מהמאגר' },
  { key: 'carts', label: 'עגלות קודמות' },
] as const;

export const CART_GROUPINGS = [
  { key: 'day', label: 'לפי יום' },
  { key: 'gap', label: 'לפי הפרש שעות' },
] as const;

export const CATEGORY_VIEW_TOGGLES = { order: 'categories.order', names: 'categories.names' } as const;
