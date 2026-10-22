/** Default shopping categories, in their original order. Mirrored in SQL (bootstrap_household). */
export const DEFAULT_SHOPPING_CATEGORIES = [
  'ירקות ופירות',
  'חלב וביצים',
  'בשר ודגים',
  'מאפים',
  'מזון יבש',
  'קפואים',
  'ניקיון',
  'היגיינה',
  'שונות',
] as const;

/** Category that products fall back to when their category is deleted. */
export const FALLBACK_SHOPPING_CATEGORY = 'שונות';

export const UNITS = ['יח׳', 'ק״ג', 'גרם', 'ליטר', 'מ״ל', 'אריזה', 'חבילה'] as const;

/** Default gap (hours) between "bought" marks that splits carts. */
export const DEFAULT_CART_GAP_HOURS = 2;

/** Products not bought for this many months leave the catalog. */
export const PRODUCT_RETENTION_MONTHS = 12;
