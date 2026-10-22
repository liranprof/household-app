export const ROLES = ['owner', 'admin', 'member'] as const;
export type Role = (typeof ROLES)[number];

/** Invitation links validity. Supabase caps email-link expiry at 24h, so this is the effective value. */
export const INVITE_VALID_HOURS = 24;

/** Password policy — mirrored in supabase/config.toml (minimum_password_length, password_requirements). */
export const MIN_PASSWORD_LENGTH = 8;
export const isStrongPassword = (p: string) => p.length >= MIN_PASSWORD_LENGTH && /\p{L}/u.test(p) && /\d/.test(p);

export const DEFAULT_ASSIGNEE_OPTIONS = ['me', 'all', 'none'] as const;
export type DefaultAssignee = (typeof DEFAULT_ASSIGNEE_OPTIONS)[number];
