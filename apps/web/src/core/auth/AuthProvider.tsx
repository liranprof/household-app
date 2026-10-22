import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '@/core/supabase';
import { disablePushOnThisDevice } from '@/core/push';
import type { Member, UserPrefs } from '@/core/types';

type AuthState =
  | { status: 'loading' }
  | { status: 'signed_out' }
  | { status: 'bootstrap'; session: Session }
  | { status: 'no_access'; session: Session }
  | { status: 'ready'; session: Session; me: Member; members: Member[]; prefs: UserPrefs };

interface AuthContextValue {
  state: AuthState;
  reload: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

// Tiny offline cache so the app (names in the add form) opens without reception.
const CACHE_KEY = 'household.auth-cache';
interface AuthCache {
  userId: string;
  me: Member;
  members: Member[];
  prefs: UserPrefs;
}
function readCache(userId: string): AuthCache | null {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null') as AuthCache | null;
    return c?.userId === userId ? c : null;
  } catch {
    return null;
  }
}
function writeCache(c: AuthCache | null) {
  try {
    if (c) localStorage.setItem(CACHE_KEY, JSON.stringify(c));
    else localStorage.removeItem(CACHE_KEY);
  } catch {
    /* storage unavailable */
  }
}

async function loadState(session: Session): Promise<AuthState> {
  const userId = session.user.id;
  try {
    const { data: me, error } = await supabase.from('members').select('*').eq('user_id', userId).maybeSingle();
    if (error) throw error;
    if (!me) {
      const { data: canBootstrap } = await supabase.rpc('can_bootstrap');
      return canBootstrap ? { status: 'bootstrap', session } : { status: 'no_access', session };
    }
    if (!me.active) {
      writeCache(null);
      return { status: 'no_access', session };
    }
    const [{ data: members }, { data: prefs }] = await Promise.all([
      supabase.from('members').select('*').eq('household_id', me.household_id).order('joined_seq'),
      supabase.from('user_prefs').select('*').eq('user_id', userId).single(),
    ]);
    const ready = { me: me as Member, members: (members ?? []) as Member[], prefs: prefs as UserPrefs };
    writeCache({ userId, ...ready });
    return { status: 'ready', session, ...ready };
  } catch (err) {
    const cached = readCache(userId);
    if (cached) return { status: 'ready', session, me: cached.me, members: cached.members, prefs: cached.prefs };
    throw err;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });

  const apply = useCallback(async (session: Session | null) => {
    if (!session) {
      setState({ status: 'signed_out' });
      return;
    }
    try {
      setState(await loadState(session));
    } catch {
      setState({ status: 'signed_out' });
    }
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => apply(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'USER_UPDATED') {
        // defer: supabase-js forbids awaiting its own calls inside this callback
        setTimeout(() => apply(session), 0);
      }
    });
    return () => sub.subscription.unsubscribe();
  }, [apply]);

  // member list stays live (invitations, roles, names); a member disabled by an admin is signed out live
  const myId = state.status === 'ready' ? state.me.user_id : null;
  const householdId = state.status === 'ready' ? state.me.household_id : null;
  useEffect(() => {
    if (!myId || !householdId) return;
    const channel = supabase
      .channel(`members-${householdId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'members', filter: `household_id=eq.${householdId}` },
        (payload) => {
          const row = payload.new as Partial<Member>;
          if (row.user_id === myId && row.active === false) {
            setState((s) => ('session' in s ? { status: 'no_access', session: s.session } : s));
          } else {
            supabase.auth.getSession().then(({ data }) => apply(data.session));
          }
        })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [myId, householdId, apply]);

  const value = useMemo<AuthContextValue>(
    () => ({
      state,
      reload: async () => {
        const { data } = await supabase.auth.getSession();
        await apply(data.session);
      },
      signOut: async () => {
        writeCache(null);
        // the next person on this device must not receive this user's notifications
        await disablePushOnThisDevice().catch(() => {});
        await supabase.auth.signOut();
      },
    }),
    [state, apply],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth outside AuthProvider');
  return ctx;
}

/** For screens rendered only when signed in and a member. */
export function useSession() {
  const { state, reload } = useAuth();
  if (state.status !== 'ready') throw new Error('useSession requires a ready session');
  const isAdmin = state.me.role === 'owner' || state.me.role === 'admin';
  const activeMembers = state.members.filter((m) => m.active);
  const nameOf = (id: string | null | undefined) =>
    id === state.me.user_id ? 'אני' : (state.members.find((m) => m.user_id === id)?.display_name ?? '—');
  return { ...state, userId: state.me.user_id, isAdmin, isOwner: state.me.role === 'owner', activeMembers, nameOf, reload };
}
