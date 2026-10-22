import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSession } from '@/core/auth/AuthProvider';
import { useOnline, RequiresConnection } from '@/core/offline/useOnline';
import { supabase, unwrap } from '@/core/supabase';
import { fmtDate, fmtTime } from '@/core/format';
import { useToast, errorText } from '@/core/ui/Toast';
import type { BinRequest, Category, CategoryRenameRequest, Item } from '@/core/types';

/** "להשאיר או להעביר לסל" requests, and category rename requests for admins. */
export function RequestsPage() {
  const online = useOnline();
  const { userId, isAdmin, nameOf } = useSession();
  const toast = useToast();
  const qc = useQueryClient();

  const { data: bin = [] } = useQuery({
    queryKey: ['requests', 'bin', userId],
    queryFn: async () => {
      const reqs = unwrap(await supabase.from('bin_requests').select('*').is('answer', null).order('created_at')) as BinRequest[];
      const ids = reqs.map((r) => r.item_id);
      const items = ids.length ? (unwrap(await supabase.from('items').select('id, title, due_at').in('id', ids)) as Pick<Item, 'id' | 'title' | 'due_at'>[]) : [];
      return reqs.map((r) => ({ ...r, item: items.find((i) => i.id === r.item_id) }));
    },
    enabled: online,
  });
  const { data: renames = [] } = useQuery({
    queryKey: ['category-requests', 'pending'],
    queryFn: async () => {
      const reqs = unwrap(await supabase.from('category_name_requests').select('*').eq('status', 'pending').order('created_at')) as CategoryRenameRequest[];
      const cats = unwrap(await supabase.from('categories').select('*')) as Category[];
      return reqs.map((r) => ({ ...r, category: cats.find((c) => c.id === r.category_id) }));
    },
    enabled: online && isAdmin,
  });

  if (!online) return <RequiresConnection />;
  const refresh = () => { for (const k of ['requests', 'category-requests', 'categories', 'items', 'today', 'bin']) void qc.invalidateQueries({ queryKey: [k] }); };

  const answer = async (id: string, keep: boolean) => {
    try {
      unwrap(await supabase.rpc('answer_bin_request', { p_request: id, p_keep: keep }));
      refresh();
      toast(keep ? 'הפריט נשאר אצלך' : 'הועבר לסל שלך');
    } catch (err) {
      toast(errorText(err));
    }
  };
  const decide = async (id: string, approve: boolean) => {
    try {
      unwrap(await supabase.rpc('decide_category_rename', { p_request: id, p_approve: approve }));
      refresh();
    } catch (err) {
      toast(errorText(err));
    }
  };

  return (
    <>
      <h1 className="page-title">בקשות</h1>
      {!bin.length && !renames.length && <div className="empty">אין בקשות</div>}
      {bin.map((r) => (
        <div key={r.id} className="card stack" style={{ marginBottom: 8 }}>
          <div>
            <b>{nameOf(r.requested_by)}</b> העביר/ה לסל את <b>{r.item?.title ?? 'פריט'}</b>. להעביר גם אצלך?
          </div>
          <div className="small muted">
            בלי תשובה עד {fmtDate(r.expires_at)} {fmtTime(r.expires_at)} הפריט יעבור לסל שלך (ואפשר יהיה לשחזר).
            {r.pick_designator ? ' הראשון שבוחר "להשאיר" הופך לממנה.' : ''}
          </div>
          <div className="row">
            <button className="btn primary" onClick={() => answer(r.id, true)}>להשאיר</button>
            <button className="btn" onClick={() => answer(r.id, false)}>להעביר לסל</button>
          </div>
        </div>
      ))}
      {renames.map((r) => (
        <div key={r.id} className="card stack" style={{ marginBottom: 8 }}>
          <div>
            <b>{nameOf(r.requested_by)}</b> מבקש/ת לשנות את שם הקטגוריה "{r.category?.system_name}" ל-"{r.new_name}"
          </div>
          <div className="row">
            <button className="btn primary" onClick={() => decide(r.id, true)}>אשר</button>
            <button className="btn" onClick={() => decide(r.id, false)}>דחה</button>
          </div>
        </div>
      ))}
    </>
  );
}
