import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import type { AnnouncementCategory } from '@shared/constants';
import { api } from './api';
import type { User } from './types';

interface AuthState {
  user: User | null;
  loading: boolean;
  login: (login: string, password: string) => Promise<User>;
  logout: () => Promise<void>;
  setUser: (u: User | null) => void;
  perms: ReturnType<typeof permissions>;
}

/** Mirrors the server policy so the UI only offers actions that will succeed. */
export function permissions(u: User | null) {
  const role = u?.role;
  return {
    manageAcademics: role === 'super_admin' || role === 'academic_admin',
    managePlacement: role === 'super_admin' || role === 'placement_admin',
    manageUsers: role === 'super_admin',
    viewCommittee: role === 'super_admin' || role === 'placement_admin' || role === 'committee_member',
    isAdmin: role === 'super_admin' || role === 'academic_admin' || role === 'placement_admin',
    viewHistory: role === 'super_admin' || role === 'academic_admin' || role === 'placement_admin',
    manageAnnouncement: (c: AnnouncementCategory) =>
      role === 'super_admin' || (c === 'academic' && role === 'academic_admin') || (c === 'placement' && role === 'placement_admin'),
    get anyAnnouncement() {
      return role === 'super_admin' || role === 'academic_admin' || role === 'placement_admin';
    },
  };
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => api<{ user: User | null }>('/auth/me').then((r) => r.user),
    staleTime: 60_000,
    retry: 1,
  });

  const setUser = useCallback((u: User | null) => qc.setQueryData(['me'], u), [qc]);

  const login = useCallback(
    async (login: string, password: string) => {
      const { user } = await api<{ user: User }>('/auth/login', { method: 'POST', body: { login, password } });
      qc.clear();
      qc.setQueryData(['me'], user);
      return user;
    },
    [qc],
  );

  const logout = useCallback(async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
    qc.clear();
    qc.setQueryData(['me'], null);
  }, [qc]);

  const user = me.data ?? null;
  const value = useMemo(
    () => ({ user, loading: me.isLoading, login, logout, setUser, perms: permissions(user) }),
    [user, me.isLoading, login, logout, setUser],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}
