import { supabase, unwrap } from '@/core/supabase';
import type { ItemFull } from '@/core/types';
import { ITEM_SELECT } from '@/modules/items/constants';
import type { PaymentMethod } from './constants';

export async function markExpensePaid(itemId: string, final?: { amount: number; method: PaymentMethod }) {
  return unwrap(
    await supabase.rpc('mark_expense_paid', { p_item: itemId, p_amount: final?.amount ?? null, p_method: final?.method ?? null }),
  ) as string;
}

export async function setPaymentStatus(paymentId: string, status: 'open' | 'paid') {
  unwrap(await supabase.from('expense_payments').update({ status }).eq('id', paymentId));
}

export async function updatePayment(paymentId: string, patch: { amount?: number; due_on?: string }) {
  unwrap(await supabase.from('expense_payments').update(patch).eq('id', paymentId));
}

export async function closeBalance(itemId: string, mode: 'paid' | 'cancelled') {
  unwrap(await supabase.rpc('close_expense_balance', { p_item: itemId, p_mode: mode }));
}

/** All expenses I can see (open and closed) for reports. */
export async function fetchExpenses(userId: string): Promise<ItemFull[]> {
  const rows = unwrap(
    await supabase.from('items').select(ITEM_SELECT).eq('kind', 'expense').contains('shared_with', [userId]),
  ) as unknown as ItemFull[];
  return rows.map((r) => ({
    ...r,
    shopping_details: null,
    expense_details: Array.isArray(r.expense_details) ? (r.expense_details[0] ?? null) : r.expense_details,
    task_occurrences: [],
    expense_payments: [...(r.expense_payments ?? [])].sort((a, b) => a.seq - b.seq),
  }));
}

export async function fetchAnonymousTotals(from: string, to: string, basis: 'charge' | 'purchase') {
  return (unwrap(await supabase.rpc('anonymous_private_totals', { p_from: from, p_to: to, p_basis: basis })) ?? []) as {
    month: string;
    paid: number | null;
    expected: number | null;
  }[];
}
