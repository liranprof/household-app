// Shared item constants — used by the web app and by Edge Functions.
export const ITEM_KINDS = ['task', 'errand', 'shopping', 'expense'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

export const ITEM_STATUSES = ['open', 'done', 'cancelled'] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

export const VISIBILITIES = ['shared', 'private'] as const;
export type Visibility = (typeof VISIBILITIES)[number];

/** Finished items and bin entries are deleted this many months after they finished. */
export const RETENTION_MONTHS = 12;

/** Answer window for "keep or move to bin" requests and admin bin-empty schedules. */
export const BIN_REQUEST_HOURS = 24;

/** Undo toast duration after marking done / paid / moving to bin. */
export const UNDO_TOAST_MS = 5000;

/** Highlight duration of a freshly added item. */
export const NEW_ITEM_HIGHLIGHT_MS = 2000;

/** Fields whose change is "material" and always notifies the other assignees. */
export const MATERIAL_FIELDS = ['due_at', 'assignees', 'status', 'amount', 'cancelled', 'deleted'] as const;
/** Fields whose change is "minor" and notifies only when the editor opts in. */
export const MINOR_FIELDS = ['title', 'notes', 'attachment'] as const;
