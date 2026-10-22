import type { PaymentMethod, PrivateMode } from '@shared/expenses.ts';
export * from '@shared/expenses.ts';

export const METHOD_LABELS: Record<PaymentMethod, string> = {
  credit: 'אשראי',
  cash: 'מזומן',
  transfer: 'העברה בנקאית',
  payment_app: 'אפליקציית תשלום',
  check: "צ'ק",
  standing_order: 'הוראת קבע',
};

export const PRIVATE_MODE_LABELS: Record<PrivateMode, string> = {
  shared: 'משותפת',
  anonymous: 'פרטית אנונימית',
  hidden: 'פרטית מוסתרת',
};

export const PRIVATE_MODE_HINTS: Record<PrivateMode, string> = {
  shared: 'כולם רואים, מופיעה בדוח המשותף עם כל הפרטים',
  anonymous: 'רק את/ה רואה; בדוח המשותף נספרת בשורה "הוצאות פרטיות" בלי פרטים',
  hidden: 'רק את/ה רואה; לא מופיעה בדוח המשותף',
};

export const REPORT_TOGGLES = {
  basis: 'reports.basis',
  expected: 'reports.expected',
  noDate: 'reports.noDate',
  scope: 'reports.scope',
} as const;

export const FINANCE_TABS = [
  { key: 'open', label: 'הוצאות פתוחות' },
  { key: 'upcoming', label: 'תשלומים קרובים' },
  { key: 'reports', label: 'דוחות' },
] as const;

/** "תשלומים קרובים" looks this many days ahead. */
export const UPCOMING_DAYS = 30;
