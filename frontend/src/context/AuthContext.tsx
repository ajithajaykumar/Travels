import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest, clearCachedCsrfToken } from '../lib/api';
import type { User } from '../types';

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  refreshUser: () => Promise<User | null>;
  logout: () => Promise<void>;
  setUser: React.Dispatch<React.SetStateAction<User | null>>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshUser = useCallback(async (allowRefresh = true): Promise<User | null> => {
    try {
      const me = await apiRequest<User>('/auth/me', {}, allowRefresh);
      setUser(me);
      return me;
    } catch {
      setUser(null);
      return null;
    }
  }, []);

  useEffect(() => {
    let active = true;
    const path = window.location.pathname;
    const isAdminContext = import.meta.env.VITE_PORTAL === 'admin' || path.startsWith('/admin');
    const isLoginPage = path === '/admin/login';
    (async () => {
      const me = isAdminContext && !isLoginPage ? await refreshUser(true) : null;
      if (active) {
        setUser(me);
        setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [refreshUser]);

  useEffect(() => {
    const onAuthRequired = () => {
      clearCachedCsrfToken();
      setUser(null);
    };
    window.addEventListener('kgr:auth-required', onAuthRequired);
    return () => {
      window.removeEventListener('kgr:auth-required', onAuthRequired);
    };
  }, []);

  const logout = useCallback(async () => {
    await apiRequest('/auth/logout', { method: 'POST' }, false).catch(() => null);
    clearCachedCsrfToken();
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, refreshUser, logout, setUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
