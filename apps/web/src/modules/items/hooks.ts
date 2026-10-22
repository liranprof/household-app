import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSession } from '@/core/auth/AuthProvider';
import type { ItemFull } from '@/core/types';
import type { ItemKind } from '@shared/items.ts';
import { fetchItems } from './api';
import { NEW_ITEM_HIGHLIGHT_MS } from './constants';

export function useItems(kinds: ItemKind[] | undefined, status: 'open' | 'closed' | 'all' = 'open') {
  const { userId } = useSession();
  return useQuery({
    queryKey: ['items', kinds?.join(',') ?? 'all', status, userId],
    queryFn: () => fetchItems({ kinds, status, userId }),
  });
}

export function useInvalidateItems() {
  const qc = useQueryClient();
  return () => {
    for (const k of ['items', 'item', 'calendar', 'today', 'history', 'bin', 'reports']) void qc.invalidateQueries({ queryKey: [k] });
  };
}

/**
 * After "add": scroll to the new item and highlight it for 2 seconds.
 * If a filter hides it, `onHidden` resets filters and a short message is shown.
 */
export function useHighlight(items: ItemFull[] | undefined, isVisible: (item: ItemFull) => boolean, onHidden: () => void) {
  const location = useLocation();
  const navigate = useNavigate();
  const target = (location.state as { highlight?: string } | null)?.highlight ?? null;
  const [active, setActive] = useState<string | null>(null);
  const [filterNotice, setFilterNotice] = useState(false);
  const handled = useRef<string | null>(null);

  useEffect(() => {
    if (!target || !items || handled.current === target) return;
    const item = items.find((i) => i.id === target);
    if (!item) return;
    handled.current = target;
    if (!isVisible(item)) {
      onHidden();
      setFilterNotice(true);
      setTimeout(() => setFilterNotice(false), 3000);
    }
    setActive(target);
    requestAnimationFrame(() =>
      document.getElementById(`item-${target}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
    );
    setTimeout(() => setActive(null), NEW_ITEM_HIGHLIGHT_MS);
    navigate(location.pathname + location.search, { replace: true, state: null });
  }, [target, items, isVisible, onHidden, navigate, location.pathname, location.search]);

  return { highlighted: active, filterNotice };
}
