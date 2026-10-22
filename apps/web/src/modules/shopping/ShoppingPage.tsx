import { useCallback, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSession } from '@/core/auth/AuthProvider';
import { useOnline, RequiresConnection } from '@/core/offline/useOnline';
import { fmtDate, fmtTime, localDateKey } from '@/core/format';
import { useToast, errorText } from '@/core/ui/Toast';
import type { ItemFull } from '@/core/types';
import { setItemStatus } from '@/modules/items/api';
import { defaultAssignees } from '@/modules/items/fields';
import { useHighlight } from '@/modules/items/hooks';
import { CART_GROUPINGS, SHOPPING_TABS } from './constants';
import { addProductToList, copyToList, fetchBought, fetchCatalog, fetchOpenList, groupCarts, markBought, productKey } from './api';
import { CategoryToggles, useCategories, type DisplayCategory } from './categories';

export function ShoppingPage() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as (typeof SHOPPING_TABS)[number]['key']) ?? 'list';
  const online = useOnline();
  const cats = useCategories('shopping');

  return (
    <>
      <h1 className="page-title">קניות</h1>
      <div className="tabs">
        {SHOPPING_TABS.map((t) => (
          <button key={t.key} className={tab === t.key ? 'on' : ''} onClick={() => setParams({ tab: t.key })}>
            {t.label}
          </button>
        ))}
      </div>
      {online && <CategoryToggles {...cats} />}
      {tab === 'list' && <ShoppingList categories={cats.list} />}
      {tab === 'catalog' && (online ? <Catalog categories={cats.list} /> : <RequiresConnection />)}
      {tab === 'carts' && (online ? <Carts categories={cats.list} /> : <RequiresConnection />)}
    </>
  );
}

function groupByCategory(items: ItemFull[], categories: DisplayCategory[]) {
  const groups = categories.map((c) => ({ category: c, items: items.filter((i) => i.shopping_details?.category_id === c.id) }));
  const known = new Set(categories.map((c) => c.id));
  const rest = items.filter((i) => !i.shopping_details?.category_id || !known.has(i.shopping_details.category_id));
  return { groups: groups.filter((g) => g.items.length), rest };
}

function ShoppingList({ categories }: { categories: DisplayCategory[] }) {
  const { userId } = useSession();
  const [params, setParams] = useSearchParams();
  const day = params.get('day');
  const toast = useToast();
  const qc = useQueryClient();
  const online = useOnline();
  const { data, isLoading } = useQuery({ queryKey: ['items', 'shopping-list', userId, online], queryFn: () => fetchOpenList(userId) });

  const visible = useCallback(
    (i: ItemFull) => !day || localDateKey(i.due_at ?? i.opened_at) === day,
    [day],
  );
  const clearDay = useCallback(() => setParams({ tab: 'list' }), [setParams]);
  const { highlighted, filterNotice } = useHighlight(data?.items, visible, clearDay);

  const items = (data?.items ?? []).filter(visible);
  const { groups, rest } = groupByCategory(items, categories);

  const bought = async (item: ItemFull) => {
    try {
      const res = await markBought(item.id);
      qc.setQueryData(['items', 'shopping-list', userId, online], (old: typeof data) =>
        old ? { ...old, items: old.items.filter((i) => i.id !== item.id) } : old,
      );
      void qc.invalidateQueries({ queryKey: ['items'] });
      toast(
        res === 'queued'
          ? `נקנה · ${item.title} (יישלח כשיחזור החיבור)`
          : { text: `נקנה · ${item.title}`, undo: async () => { await setItemStatus(item.id, 'open'); void qc.invalidateQueries({ queryKey: ['items'] }); } },
      );
    } catch (err) {
      toast(errorText(err));
    }
  };

  if (isLoading) return <div className="empty">טוען…</div>;

  const row = (i: ItemFull) => (
    <div key={i.id} id={`item-${i.id}`} className={`item-row kind-shopping${highlighted === i.id ? ' highlight' : ''}`}>
      <button className="check" onClick={() => bought(i)} aria-label="נקנה" />
      {data?.offline ? (
        <div className="body grow">
          <div className="title">{i.title}</div>
        </div>
      ) : (
        <Link className="body" to={`/item/${i.id}`}>
          <div className="title">{i.title}</div>
          {i.notes && <div className="meta">{i.notes}</div>}
        </Link>
      )}
      {i.shopping_details?.quantity != null && (
        <span className="muted small">
          {i.shopping_details.quantity} {i.shopping_details.unit ?? ''}
        </span>
      )}
    </div>
  );

  return (
    <div>
      {filterNotice && <div className="chip warn">המסנן בוטל זמנית כדי להציג את הפריט החדש</div>}
      {day && (
        <div className="row">
          <span className="chip strong">{fmtDate(day)}</span>
          <button className="btn small ghost" onClick={clearDay}>הצג הכל</button>
        </div>
      )}
      {items.length === 0 && <div className="empty">הרשימה ריקה</div>}
      {groups.map((g) => (
        <section key={g.category.id}>
          <div className="section-title">{g.category.name}</div>
          {g.items.map(row)}
        </section>
      ))}
      {rest.length > 0 && (
        <section>
          <div className="section-title">{data?.offline ? 'רשימה' : 'ללא קטגוריה'}</div>
          {rest.map(row)}
        </section>
      )}
    </div>
  );
}

function Catalog({ categories }: { categories: DisplayCategory[] }) {
  const { me, userId, prefs, activeMembers } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const { data: products = [] } = useQuery({ queryKey: ['items', 'catalog'], queryFn: fetchCatalog });
  const { data: list } = useQuery({ queryKey: ['items', 'shopping-list', userId, true], queryFn: () => fetchOpenList(userId) });
  const onList = new Set((list?.items ?? []).map((i) => productKey(i.title)));
  const filtered = products.filter((p) => !q || p.name.includes(q.trim()));

  return (
    <div className="stack">
      <input className="input" placeholder="חיפוש מוצר" value={q} onChange={(e) => setQ(e.target.value)} />
      {categories.map((c) => {
        const ps = filtered.filter((p) => p.category_id === c.id);
        if (!ps.length) return null;
        return (
          <section key={c.id}>
            <div className="section-title">{c.name}</div>
            <div className="row">
              {ps.map((p) => {
                const already = onList.has(p.name_key);
                return (
                  <button
                    key={p.id}
                    className={`btn small${already ? '' : ' primary'}`}
                    disabled={already}
                    onClick={async () => {
                      try {
                        await addProductToList(p, me.household_id, defaultAssignees(prefs.default_assignee, userId, activeMembers.map((m) => m.user_id)));
                        void qc.invalidateQueries({ queryKey: ['items'] });
                        toast(`נוסף לרשימה · ${p.name}`);
                      } catch (err) {
                        toast(errorText(err));
                      }
                    }}
                  >
                    {already ? '✓ ' : '+ '}
                    {p.name}
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}
      {!filtered.length && <div className="empty">אין מוצרים במאגר. כל מוצר שנוסף לרשימה נשמר כאן.</div>}
    </div>
  );
}

function Carts({ categories }: { categories: DisplayCategory[] }) {
  const { me, userId, prefs, activeMembers, nameOf } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const [mode, setMode] = useState<'day' | 'gap'>('gap');
  const [buyer, setBuyer] = useState<string>('');
  const [openCart, setOpenCart] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const { data: bought = [] } = useQuery({ queryKey: ['history', 'bought', userId], queryFn: () => fetchBought(userId) });
  const { data: list } = useQuery({ queryKey: ['items', 'shopping-list', userId, true], queryFn: () => fetchOpenList(userId) });

  const carts = useMemo(
    () => groupCarts(bought, mode, Number(prefs.cart_gap_hours) || 2, localDateKey).filter((c) => !buyer || c.buyers.includes(buyer)),
    [bought, mode, prefs.cart_gap_hours, buyer],
  );
  const catName = (id: string | null | undefined) => categories.find((c) => c.id === id)?.name ?? '';

  return (
    <div className="stack">
      <div className="row">
        <div className="seg">
          {CART_GROUPINGS.map((g) => (
            <button key={g.key} className={mode === g.key ? 'on' : ''} onClick={() => setMode(g.key)}>
              {g.label}
              {g.key === 'gap' ? ` (${prefs.cart_gap_hours})` : ''}
            </button>
          ))}
        </div>
        <select className="input" style={{ width: 'auto' }} value={buyer} onChange={(e) => setBuyer(e.target.value)}>
          <option value="">כל הקונים</option>
          {activeMembers.map((m) => (
            <option key={m.user_id} value={m.user_id}>
              {nameOf(m.user_id)}
            </option>
          ))}
        </select>
      </div>
      {!carts.length && <div className="empty">אין עגלות ב-12 החודשים האחרונים</div>}
      {carts.map((c) => {
        const isOpen = openCart === c.key;
        return (
          <div key={c.key} className="card">
            <button className="btn ghost" style={{ width: '100%', textAlign: 'start' }} onClick={() => { setOpenCart(isOpen ? null : c.key); setSelected(new Set()); setSkipped(new Set()); }}>
              <b>{fmtDate(c.start)}</b> {fmtTime(c.start)} · {c.items.length} פריטים · {c.buyers.map(nameOf).join(', ')}
            </button>
            {isOpen && (
              <div className="stack" style={{ marginTop: 8 }}>
                <div className="row">
                  <button className="btn small" onClick={() => setSelected(new Set(c.items.map((i) => i.id)))}>סמן הכל</button>
                  <span className="grow" />
                  <button
                    className="btn small primary"
                    disabled={!selected.size}
                    onClick={async () => {
                      try {
                        const res = await copyToList(
                          c.items.filter((i) => selected.has(i.id)),
                          list?.items ?? [],
                          me.household_id,
                          defaultAssignees(prefs.default_assignee, userId, activeMembers.map((m) => m.user_id)),
                        );
                        setSkipped(new Set(res.skipped));
                        void qc.invalidateQueries({ queryKey: ['items'] });
                        toast(`הועתקו ${res.copied} פריטים${res.skipped.length ? ` · ${res.skipped.length} כבר ברשימה` : ''}`);
                      } catch (err) {
                        toast(errorText(err));
                      }
                    }}
                  >
                    העתק לרשימה
                  </button>
                </div>
                {c.items.map((i) => (
                  <label key={i.id} className="row nowrap">
                    <input
                      type="checkbox"
                      checked={selected.has(i.id)}
                      onChange={(e) => {
                        const s = new Set(selected);
                        if (e.target.checked) s.add(i.id);
                        else s.delete(i.id);
                        setSelected(s);
                      }}
                    />
                    <span className="grow">
                      {i.title}{' '}
                      {i.shopping_details?.quantity != null && (
                        <span className="muted small">
                          {i.shopping_details.quantity} {i.shopping_details.unit ?? ''}
                        </span>
                      )}
                    </span>
                    <span className="muted small">{catName(i.shopping_details?.category_id)}</span>
                    {skipped.has(i.id) && <span className="chip warn">כבר ברשימה</span>}
                  </label>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
