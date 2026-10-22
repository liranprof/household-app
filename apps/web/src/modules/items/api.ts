import imageCompression from 'browser-image-compression';
import { supabase, unwrap } from '@/core/supabase';
import type { Attachment, HistoryEntry, ItemFull, ShoppingDetails, ExpenseDetails, Item } from '@/core/types';
import type { QueuedFile } from '@/core/offline/db';
import { registerOpHandler } from '@/core/offline/queue';
import { ATTACHMENTS_BUCKET, DOCUMENT_MAX_MB, IMAGE_TARGET_MB } from '@shared/attachments.ts';
import type { ItemKind, Visibility } from '@shared/items.ts';
import type { ItemLocation } from '@shared/location.ts';
import type { Recurrence } from '@shared/tasks.ts';
import type { PaymentMethod } from '@shared/expenses.ts';
import { ITEM_SELECT, QUEUE_OP_CREATE } from './constants';

export interface NewItemInput {
  clientId: string;
  householdId: string;
  kind: ItemKind;
  title: string;
  notes?: string | null;
  dueAt?: string | null;
  dueHasTime?: boolean;
  assignees: string[];
  visibility: Visibility;
  location?: ItemLocation | null;
  recurrence?: Recurrence | null;
  reminderOffsetMinutes?: number | null;
  /** phone time when the item was added (offline items keep it) */
  openedAt: string;
  shopping?: Partial<Omit<ShoppingDetails, 'item_id'>>;
  expense?: Partial<Omit<ExpenseDetails, 'item_id'>>;
  alreadyPaid?: { amount: number; method: PaymentMethod } | null;
}

function normalize(row: ItemFull): ItemFull {
  // PostgREST returns 1:1 children as an object (or array when the FK isn't unique-detected)
  const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);
  return {
    ...row,
    shopping_details: one(row.shopping_details),
    expense_details: one(row.expense_details),
    task_occurrences: [...(row.task_occurrences ?? [])].sort((a, b) => a.due_at.localeCompare(b.due_at)),
    expense_payments: [...(row.expense_payments ?? [])].sort((a, b) => a.seq - b.seq),
  };
}

export async function fetchItems(query: {
  kinds?: ItemKind[];
  status?: 'open' | 'closed' | 'all';
  userId: string;
}): Promise<ItemFull[]> {
  let q = supabase.from('items').select(ITEM_SELECT).contains('shared_with', [query.userId]);
  if (query.kinds) q = q.in('kind', query.kinds);
  if (query.status === 'open') q = q.eq('status', 'open');
  if (query.status === 'closed') q = q.neq('status', 'open');
  const rows = unwrap(await q.order('due_at', { ascending: true, nullsFirst: false }).order('opened_at'));
  return (rows as unknown as ItemFull[]).map(normalize);
}

export async function fetchItem(id: string): Promise<ItemFull | null> {
  const row = unwrap(await supabase.from('items').select(ITEM_SELECT).eq('id', id).maybeSingle());
  return row ? normalize(row as unknown as ItemFull) : null;
}

/** Creates the item and its details. Idempotent by clientId so a replayed offline op never duplicates. */
export async function createItem(input: NewItemInput, files: (File | QueuedFile)[] = []): Promise<string> {
  const { data: existing } = await supabase.from('items').select('id').eq('client_id', input.clientId).maybeSingle();
  let id = existing?.id as string | undefined;

  if (!id) {
    const inserted = unwrap(
      await supabase
        .from('items')
        .insert({
          client_id: input.clientId,
          household_id: input.householdId,
          kind: input.kind,
          title: input.title.trim(),
          notes: input.notes || null,
          due_at: input.dueAt ?? null,
          due_has_time: input.dueHasTime ?? false,
          assignees: input.assignees,
          visibility: input.visibility,
          location: input.location ?? null,
          recurrence: input.recurrence ?? null,
          reminder_offset_minutes: input.reminderOffsetMinutes ?? null,
          opened_at: input.openedAt,
        })
        .select('id')
        .single(),
    );
    id = inserted!.id as string;

    if (input.kind === 'shopping') {
      unwrap(await supabase.from('shopping_details').insert({ item_id: id, ...input.shopping }));
    }
    if (input.kind === 'expense') {
      unwrap(await supabase.from('expense_details').insert({ item_id: id, ...input.expense }));
      if (input.alreadyPaid) {
        unwrap(
          await supabase.rpc('mark_expense_paid', {
            p_item: id,
            p_amount: input.alreadyPaid.amount,
            p_method: input.alreadyPaid.method,
          }),
        );
      }
    }
  }

  for (const f of files) {
    const file = f instanceof File ? f : new File([f.blob], f.name, { type: f.type });
    await uploadAttachment(input.householdId, id, file);
  }
  return id;
}

registerOpHandler(QUEUE_OP_CREATE, async (payload, files) => {
  await createItem(payload as NewItemInput, files);
});

export async function updateItem(id: string, patch: Partial<Item>, notifyMinor = false) {
  unwrap(await supabase.from('items').update({ ...patch, notify_minor: notifyMinor }).eq('id', id));
}

export async function updateShopping(itemId: string, patch: Partial<ShoppingDetails>) {
  unwrap(await supabase.from('shopping_details').update(patch).eq('item_id', itemId));
}

export async function updateExpense(itemId: string, patch: Partial<ExpenseDetails>) {
  unwrap(await supabase.from('expense_details').update(patch).eq('item_id', itemId));
}

export async function setItemStatus(id: string, status: Item['status']) {
  await updateItem(id, { status });
}

export async function setOccurrenceStatus(id: string, status: 'open' | 'done' | 'skipped') {
  unwrap(await supabase.from('task_occurrences').update({ status }).eq('id', id));
}

// ---- bin ----
export async function moveToBin(id: string) {
  unwrap(await supabase.rpc('move_to_bin', { p_item: id }));
}
export async function restoreFromBin(id: string) {
  unwrap(await supabase.rpc('restore_from_bin', { p_item: id }));
}
export async function purgeFromBin(id: string) {
  unwrap(await supabase.rpc('purge_from_bin', { p_item: id }));
}

// ---- reminders ----
export async function snooze(itemId: string, rowId: string | null, minutes: number | null) {
  return unwrap(await supabase.rpc('snooze_item', { p_item: itemId, p_row: rowId, p_minutes: minutes })) as string;
}

// ---- attachments ----
async function prepareFile(file: File): Promise<File> {
  if (file.type.startsWith('image/')) {
    const out = await imageCompression(file, { maxSizeMB: IMAGE_TARGET_MB, maxWidthOrHeight: 2560, useWebWorker: true });
    return new File([out], file.name, { type: out.type });
  }
  if (file.type.startsWith('video/')) throw new Error('סרטונים לא נתמכים בתוכנית הנוכחית');
  if (file.size > DOCUMENT_MAX_MB * 1024 * 1024) throw new Error(`קובץ עד ${DOCUMENT_MAX_MB}MB`);
  return file;
}

function storagePath(householdId: string, itemId: string, name: string) {
  const safe = name.replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(-80);
  return `${householdId}/${itemId}/${crypto.randomUUID()}-${safe}`;
}

export async function uploadAttachment(householdId: string, itemId: string, raw: File) {
  const file = await prepareFile(raw);
  const path = storagePath(householdId, itemId, file.name);
  const up = await supabase.storage.from(ATTACHMENTS_BUCKET).upload(path, file, { contentType: file.type });
  if (up.error) throw new Error(up.error.message);
  unwrap(
    await supabase.from('attachments').insert({
      household_id: householdId,
      item_id: itemId,
      storage_path: path,
      file_name: raw.name,
      mime_type: file.type,
      size: file.size,
    }),
  );
}

export async function replaceAttachment(att: Attachment, householdId: string, raw: File) {
  const file = await prepareFile(raw);
  const path = storagePath(householdId, att.item_id, file.name);
  const up = await supabase.storage.from(ATTACHMENTS_BUCKET).upload(path, file, { contentType: file.type });
  if (up.error) throw new Error(up.error.message);
  unwrap(
    await supabase
      .from('attachments')
      .update({ storage_path: path, mime_type: file.type, size: file.size })
      .eq('id', att.id),
  );
}

export async function renameAttachment(id: string, fileName: string) {
  unwrap(await supabase.from('attachments').update({ file_name: fileName }).eq('id', id));
}

export async function deleteAttachment(id: string) {
  unwrap(await supabase.from('attachments').delete().eq('id', id));
}

export async function fetchAttachments(itemId: string): Promise<Attachment[]> {
  return unwrap(await supabase.from('attachments').select('*').eq('item_id', itemId).order('created_at')) as Attachment[];
}

export async function attachmentUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from(ATTACHMENTS_BUCKET).createSignedUrl(path, 60 * 5);
  if (error) throw new Error(error.message);
  return data.signedUrl;
}

export async function fetchHistory(itemId: string): Promise<HistoryEntry[]> {
  return unwrap(
    await supabase.from('item_history').select('*').eq('item_id', itemId).order('at', { ascending: false }).limit(100),
  ) as HistoryEntry[];
}
