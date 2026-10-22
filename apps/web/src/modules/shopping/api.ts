import { supabase, unwrap } from '@/core/supabase';
import { enqueue, registerOpHandler } from '@/core/offline/queue';
import { readSnapshot, saveSnapshot } from '@/core/offline/db';
import type { ItemFull, Product } from '@/core/types';
import { fetchItems, createItem, setItemStatus } from '@/modules/items/api';
import { RETENTION_MONTHS } from '@shared/items.ts';
import { QUEUE_OP_MARK_BOUGHT, SHOPPING_SNAPSHOT_KEY } from './constants';

export const productKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/** Open list. Online: from the server (and refresh the device copy). Offline: the device copy. */
export async function fetchOpenList(userId: string): Promise<{ items: ItemFull[]; offline: boolean }> {
  if (!navigator.onLine) return { items: (await readSnapshot<ItemFull[]>(SHOPPING_SNAPSHOT_KEY)) ?? [], offline: true };
  try {
    const items = await fetchItems({ kinds: ['shopping'], status: 'open', userId });
    await saveSnapshot(SHOPPING_SNAPSHOT_KEY, items);
    return { items, offline: false };
  } catch (err) {
    const cached = await readSnapshot<ItemFull[]>(SHOPPING_SNAPSHOT_KEY);
    if (cached) return { items: cached, offline: true };
    throw err;
  }
}

/** "נקנה" works offline: the device copy drops the item and the mark is queued. */
export async function markBought(itemId: string): Promise<'sent' | 'queued'> {
  const cached = (await readSnapshot<ItemFull[]>(SHOPPING_SNAPSHOT_KEY)) ?? [];
  await saveSnapshot(SHOPPING_SNAPSHOT_KEY, cached.filter((i) => i.id !== itemId));
  if (!navigator.onLine) {
    await enqueue(QUEUE_OP_MARK_BOUGHT, { itemId });
    return 'queued';
  }
  await setItemStatus(itemId, 'done');
  return 'sent';
}

// both of you marking the same item offline: it simply stays bought
registerOpHandler(QUEUE_OP_MARK_BOUGHT, async (payload) => {
  const { itemId } = payload as { itemId: string };
  unwrap(await supabase.from('items').update({ status: 'done' }).eq('id', itemId).eq('status', 'open'));
});

export async function fetchCatalog(): Promise<Product[]> {
  return unwrap(await supabase.from('products').select('*').order('name')) as Product[];
}

export async function addProductToList(p: Product, householdId: string, assignees: string[]) {
  return createItem({
    clientId: crypto.randomUUID(),
    householdId,
    kind: 'shopping',
    title: p.name,
    assignees,
    visibility: 'shared',
    openedAt: new Date().toISOString(),
    shopping: { quantity: p.last_quantity, unit: p.last_unit, category_id: p.category_id },
  });
}

/** Everything bought in the last 12 months — the source of carts. */
export async function fetchBought(userId: string): Promise<ItemFull[]> {
  const since = new Date();
  since.setMonth(since.getMonth() - RETENTION_MONTHS);
  const rows = unwrap(
    await supabase
      .from('items')
      .select('*, shopping_details(*)')
      .eq('kind', 'shopping')
      .eq('status', 'done')
      .contains('shared_with', [userId])
      .gte('closed_at', since.toISOString())
      .order('closed_at', { ascending: false }),
  ) as unknown as ItemFull[];
  return rows.map((r) => ({
    ...r,
    shopping_details: Array.isArray(r.shopping_details) ? (r.shopping_details[0] ?? null) : r.shopping_details,
    task_occurrences: [],
    expense_payments: [],
  }));
}

export interface Cart {
  key: string;
  start: string;
  end: string;
  buyers: string[];
  items: ItemFull[];
}

/** Carts are a view: bought items grouped by day, or split where the gap between "bought" marks exceeds X hours. */
export function groupCarts(bought: ItemFull[], mode: 'day' | 'gap', gapHours: number, dayKey: (iso: string) => string): Cart[] {
  const sorted = [...bought].sort((a, b) => (a.closed_at ?? '').localeCompare(b.closed_at ?? ''));
  const carts: Cart[] = [];
  for (const it of sorted) {
    const at = it.closed_at!;
    const last = carts[carts.length - 1];
    const sameCart =
      last &&
      (mode === 'day'
        ? dayKey(last.end) === dayKey(at)
        : new Date(at).getTime() - new Date(last.end).getTime() <= gapHours * 3600_000);
    if (sameCart) {
      last.items.push(it);
      last.end = at;
      if (it.closed_by && !last.buyers.includes(it.closed_by)) last.buyers.push(it.closed_by);
    } else {
      carts.push({ key: `${it.id}`, start: at, end: at, buyers: it.closed_by ? [it.closed_by] : [], items: [it] });
    }
  }
  return carts.reverse();
}

/** "העתק לרשימה": each selected item becomes a new list item; ones already on the list are skipped. */
export async function copyToList(
  items: ItemFull[],
  openList: ItemFull[],
  householdId: string,
  assignees: string[],
): Promise<{ copied: number; skipped: string[] }> {
  const onList = new Set(openList.map((i) => productKey(i.title)));
  const skipped: string[] = [];
  let copied = 0;
  for (const it of items) {
    const key = productKey(it.title);
    if (onList.has(key)) {
      skipped.push(it.id);
      continue;
    }
    onList.add(key);
    await createItem({
      clientId: crypto.randomUUID(),
      householdId,
      kind: 'shopping',
      title: it.title,
      notes: it.notes,
      assignees,
      visibility: 'shared',
      openedAt: new Date().toISOString(),
      shopping: {
        quantity: it.shopping_details?.quantity ?? null,
        unit: it.shopping_details?.unit ?? null,
        category_id: it.shopping_details?.category_id ?? null,
      },
    });
    copied++;
  }
  return { copied, skipped };
}
