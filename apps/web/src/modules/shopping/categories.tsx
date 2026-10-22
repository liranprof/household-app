// Categories with personal names / order and the "סדר: מקורי / שלי", "שמות: מערכת / שלי" display toggles.
import { useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSession } from '@/core/auth/AuthProvider';
import { supabase, unwrap } from '@/core/supabase';
import { useViewToggle } from '@/core/prefs';
import type { Category, CategoryPref } from '@/core/types';
import { CATEGORY_VIEW_TOGGLES } from './constants';

export interface DisplayCategory extends Category {
  name: string;
  personalName: string | null;
}

export function useCategoryData(kind: 'shopping' | 'expense') {
  const { userId } = useSession();
  return useQuery({
    queryKey: ['categories', kind, userId],
    queryFn: async () => {
      const [cats, prefs] = await Promise.all([
        supabase.from('categories').select('*').eq('kind', kind).order('created_seq'),
        supabase.from('user_category_prefs').select('*').eq('user_id', userId),
      ]);
      return { categories: unwrap(cats) as Category[], prefs: unwrap(prefs) as CategoryPref[] };
    },
    staleTime: 60_000,
  });
}

export function useCategories(kind: 'shopping' | 'expense') {
  const { data, isLoading } = useCategoryData(kind);
  const [order, setOrder] = useViewToggle<'original' | 'mine'>(CATEGORY_VIEW_TOGGLES.order, 'original');
  const [names, setNames] = useViewToggle<'system' | 'mine'>(CATEGORY_VIEW_TOGGLES.names, 'system');

  const list = useMemo<DisplayCategory[]>(() => {
    if (!data) return [];
    const prefOf = (id: string) => data.prefs.find((p) => p.category_id === id);
    const out = data.categories.map((c) => {
      const p = prefOf(c.id);
      return { ...c, personalName: p?.personal_name ?? null, name: names === 'mine' && p?.personal_name ? p.personal_name : c.system_name };
    });
    if (order === 'mine') {
      out.sort((a, b) => (prefOf(a.id)?.sort_order ?? 1e6 + a.created_seq) - (prefOf(b.id)?.sort_order ?? 1e6 + b.created_seq));
    }
    return out;
  }, [data, order, names]);

  return { list, isLoading, order, setOrder, names, setNames, prefs: data?.prefs ?? [] };
}

export function CategoryToggles({ order, setOrder, names, setNames }: ReturnType<typeof useCategories>) {
  return (
    <div className="row small">
      <span className="muted">סדר:</span>
      <div className="seg">
        <button className={order === 'original' ? 'on' : ''} onClick={() => setOrder('original')}>מקורי</button>
        <button className={order === 'mine' ? 'on' : ''} onClick={() => setOrder('mine')}>שלי</button>
      </div>
      <span className="muted">שמות:</span>
      <div className="seg">
        <button className={names === 'system' ? 'on' : ''} onClick={() => setNames('system')}>מערכת</button>
        <button className={names === 'mine' ? 'on' : ''} onClick={() => setNames('mine')}>שלי</button>
      </div>
    </div>
  );
}

export function useCategoryActions() {
  const { userId, me, isAdmin } = useSession();
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['categories'] });

  return {
    async setPersonal(categoryId: string, patch: { personal_name?: string | null; sort_order?: number | null }) {
      unwrap(await supabase.from('user_category_prefs').upsert({ user_id: userId, category_id: categoryId, ...patch }));
      await refresh();
    },
    /** "החזר לשם המערכת": deletes the personal name for good. */
    async resetPersonalName(categoryId: string) {
      unwrap(await supabase.from('user_category_prefs').update({ personal_name: null }).eq('user_id', userId).eq('category_id', categoryId));
      await refresh();
    },
    async saveOrder(ids: string[]) {
      unwrap(
        await supabase
          .from('user_category_prefs')
          .upsert(ids.map((id, i) => ({ user_id: userId, category_id: id, sort_order: i }))),
      );
      await refresh();
    },
    async add(kind: 'shopping' | 'expense', name: string) {
      unwrap(await supabase.from('categories').insert({ household_id: me.household_id, kind, system_name: name.trim() }));
      await refresh();
    },
    async remove(id: string) {
      unwrap(await supabase.from('categories').delete().eq('id', id));
      await refresh();
    },
    /** Admins rename directly; others send a request that admins approve. Returns true when applied now. */
    async renameSystem(id: string, newName: string): Promise<boolean> {
      if (isAdmin) {
        unwrap(await supabase.from('categories').update({ system_name: newName.trim() }).eq('id', id));
        await refresh();
        return true;
      }
      unwrap(
        await supabase
          .from('category_name_requests')
          .insert({ household_id: me.household_id, category_id: id, new_name: newName.trim() }),
      );
      return false;
    },
  };
}
