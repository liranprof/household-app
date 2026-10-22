export const PAYMENT_METHODS = ['credit', 'cash', 'transfer', 'payment_app', 'check', 'standing_order'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PRIVATE_MODES = ['shared', 'anonymous', 'hidden'] as const;
export type PrivateMode = (typeof PRIVATE_MODES)[number];
/** Default mode when an expense is marked private. */
export const DEFAULT_PRIVATE_MODE: PrivateMode = 'anonymous';

export const PAYMENT_STATUSES = ['open', 'paid', 'cancelled'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const CURRENCY = '₪';
