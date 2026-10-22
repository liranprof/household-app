// Live updates: any change the other person makes refreshes the matching queries.
import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/core/supabase';

const TABLE_KEYS: Record<string, string[]> = {
  items: ['items', 'item', 'calendar', 'today', 'history', 'bin'],
  shopping_details: ['items', 'item'],
  expense_details: ['items', 'item', 'reports'],
  task_occurrences: ['items', 'item', 'calendar', 'today'],
  expense_payments: ['items', 'item', 'calendar', 'today', 'reports'],
  bin_requests: ['requests', 'today'],
  category_name_requests: ['category-requests', 'today'],
  categories: ['categories'],
  attachments: ['attachments'],
};

export function useRealtimeInvalidation(householdId: string) {
  const qc = useQueryClient();
  useEffect(() => {
    let pending = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      pending.forEach((key) => void qc.invalidateQueries({ queryKey: [key] }));
      pending = new Set();
      timer = null;
    };
    const channel = supabase.channel(`household-${householdId}`);
    for (const table of Object.keys(TABLE_KEYS)) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table }, () => {
        TABLE_KEYS[table].forEach((k) => pending.add(k));
        timer ??= setTimeout(flush, 300);
      });
    }
    channel.subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [householdId, qc]);
}
