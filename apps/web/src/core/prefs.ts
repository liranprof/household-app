// Per-user view toggles ("the last state is remembered for each user"), stored in user_prefs.view_toggles.
import { useCallback, useState } from 'react';
import { useSession } from '@/core/auth/AuthProvider';
import { supabase } from '@/core/supabase';

let pending: Record<string, unknown> = {};
let timer: ReturnType<typeof setTimeout> | null = null;

function persist(userId: string, base: Record<string, unknown>, patch: Record<string, unknown>) {
  pending = { ...pending, ...patch };
  if (timer) clearTimeout(timer);
  timer = setTimeout(async () => {
    const merged = { ...base, ...pending };
    pending = {};
    timer = null;
    await supabase.from('user_prefs').update({ view_toggles: merged }).eq('user_id', userId);
  }, 600);
}

export function useViewToggle<T>(key: string, fallback: T): [T, (v: T) => void] {
  const { prefs, userId } = useSession();
  const [value, setValue] = useState<T>(() => (prefs.view_toggles?.[key] as T | undefined) ?? fallback);
  const set = useCallback(
    (v: T) => {
      setValue(v);
      prefs.view_toggles = { ...prefs.view_toggles, [key]: v };
      persist(userId, prefs.view_toggles, { [key]: v });
    },
    [key, prefs, userId],
  );
  return [value, set];
}
