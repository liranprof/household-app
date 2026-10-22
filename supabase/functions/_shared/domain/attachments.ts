export const ATTACHMENTS_BUCKET = 'attachments';
/** Images are compressed on the phone to about this size before upload. */
export const IMAGE_TARGET_MB = 1;
export const DOCUMENT_MAX_MB = 20;
/** Free-plan storage quota shown in household admin. */
export const STORAGE_QUOTA_BYTES = 1024 * 1024 * 1024;

export const ALLOWED_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
] as const;
