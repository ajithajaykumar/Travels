import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../lib/api';
import type { PublicBootstrap } from '../types';

interface SiteDataContextValue {
  data: PublicBootstrap | null;
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
}

const SiteDataContext = createContext<SiteDataContextValue | undefined>(undefined);

export function SiteDataProvider({ children }: { children: React.ReactNode }) {
  const [data, setData] = useState<PublicBootstrap | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const lastFetchedAt = useRef(0);

  const reload = useCallback(async () => {
    try {
      setError(null);
      const res = await apiRequest<PublicBootstrap>('/public/bootstrap');
      lastFetchedAt.current = Date.now();
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load KGR Travels fleet data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  useEffect(() => {
    const refreshIfStale = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastFetchedAt.current > 15000) {
        reload();
      }
    };
    document.addEventListener('visibilitychange', refreshIfStale);
    return () => {
      document.removeEventListener('visibilitychange', refreshIfStale);
    };
  }, [reload]);

  return (
    <SiteDataContext.Provider value={{ data, loading, error, reload }}>
      {children}
    </SiteDataContext.Provider>
  );
}

export function useSiteData(): SiteDataContextValue {
  const ctx = useContext(SiteDataContext);
  if (!ctx) throw new Error('useSiteData must be used inside SiteDataProvider');
  return ctx;
}
