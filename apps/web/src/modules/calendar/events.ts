// Turns items into calendar entries and computes the before/after counters.
import { isOverdue, localDateKey, localToIso } from '@/core/format';
import type { ItemFull } from '@/core/types';
import type { ItemKind } from '@shared/items.ts';

export interface CalEvent {
  key: string;
  itemId: string;
  title: string;
  kind: ItemKind | 'shopping-day';
  day: string;
  at: string;
  hasTime: boolean;
  overdue: boolean;
  done: boolean;
  openedTag: boolean;
  tags: string[];
  count?: number;
}

export type Scope = 'mine' | 'both' | 'none' | 'other';

export function scopeOf(item: ItemFull, userId: string): Scope {
  if (!item.assignees.length) return 'none';
  if (!item.assignees.includes(userId)) return 'other';
  return item.assignees.length === 1 ? 'mine' : 'both';
}

/** Entries for one item. Only items in my responsibility, shared responsibility, or without an assignee. */
export function eventsOf(item: ItemFull, userId: string, includeDone: boolean): CalEvent[] {
  const scope = scopeOf(item, userId);
  if (scope === 'other') return [];
  const tags = [
    ...(scope === 'both' ? ['שנינו'] : []),
    ...(scope === 'none' ? ['ללא אחראי'] : []),
    ...(item.visibility === 'private' ? ['🔒'] : []),
  ];
  const base = { itemId: item.id, title: item.title, kind: item.kind, tags };
  const out: CalEvent[] = [];

  if (item.recurrence) {
    for (const o of item.task_occurrences) {
      const done = o.status !== 'open';
      if (done && !includeDone) continue;
      out.push({ ...base, key: o.id, day: localDateKey(o.due_at), at: o.due_at, hasTime: item.due_has_time,
        overdue: !done && isOverdue(o.due_at, item.due_has_time), done, openedTag: false });
    }
    return out;
  }

  if (item.kind === 'expense' && item.expense_payments.length) {
    for (const p of item.expense_payments) {
      const done = p.status !== 'open';
      if (done && !includeDone) continue;
      const at = localToIso(p.due_on);
      out.push({ ...base, key: p.id, title: `${item.title} · ${p.seq}/${item.expense_payments.length}`, day: p.due_on, at, hasTime: false,
        overdue: !done && isOverdue(at, false), done, openedTag: false });
    }
    return out;
  }

  const done = item.status !== 'open';
  if (done && !includeDone) return out;
  // expenses without a date aren't on the calendar; other undated items sit on their opening day
  if (!item.due_at && item.kind === 'expense') return out;
  const at = item.due_at ?? item.opened_at;
  out.push({ ...base, key: item.id, day: localDateKey(at), at, hasTime: item.due_at ? item.due_has_time : false,
    overdue: !done && isOverdue(item.due_at, item.due_has_time), done, openedTag: !item.due_at });
  return out;
}

/** Shopping items without a due date collapse into one "קניות (N)" row per day. */
export function buildEvents(items: ItemFull[], userId: string, includeDone: boolean, hideExpenses: boolean): CalEvent[] {
  const events: CalEvent[] = [];
  const shoppingByDay = new Map<string, number>();
  for (const it of items) {
    if (hideExpenses && it.kind === 'expense') continue;
    if (it.kind === 'shopping' && !it.due_at) {
      if (it.status !== 'open' && !includeDone) continue;
      const day = localDateKey(it.opened_at);
      shoppingByDay.set(day, (shoppingByDay.get(day) ?? 0) + 1);
      continue;
    }
    events.push(...eventsOf(it, userId, includeDone));
  }
  for (const [day, count] of shoppingByDay) {
    events.push({ key: `shopping-${day}`, itemId: '', title: `קניות (${count})`, kind: 'shopping-day', day, at: localToIso(day), hasTime: false,
      overdue: false, done: false, openedTag: false, tags: [], count });
  }
  return events.sort((a, b) => a.at.localeCompare(b.at));
}

export interface CounterTarget {
  day: string;
  itemId: string;
}

/**
 * Open items counted for the counters: only mine-alone, plus "שנינו" / "ללא אחראי" when toggled.
 * A recurring item counts once, by its next open occurrence.
 */
export function counterDates(items: ItemFull[], userId: string, withBoth: boolean, withNone: boolean, hideExpenses: boolean): CounterTarget[] {
  const out: CounterTarget[] = [];
  for (const it of items) {
    if (it.status !== 'open' || it.kind === 'shopping' || (hideExpenses && it.kind === 'expense')) continue;
    const scope = scopeOf(it, userId);
    if (scope === 'other' || (scope === 'both' && !withBoth) || (scope === 'none' && !withNone)) continue;
    let at: string | null;
    if (it.recurrence) at = it.task_occurrences.find((o) => o.status === 'open')?.due_at ?? null;
    else if (it.expense_payments.length) {
      const p = it.expense_payments.find((x) => x.status === 'open');
      at = p ? localToIso(p.due_on) : null;
    } else at = it.due_at ?? (it.kind === 'expense' ? null : it.opened_at);
    if (at) out.push({ day: localDateKey(at), itemId: it.id });
  }
  return out.sort((a, b) => a.day.localeCompare(b.day));
}
