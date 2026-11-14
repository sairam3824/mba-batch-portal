import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { REALTIME_CHANNEL, type Topic } from '@shared/constants';

const TOPIC_KEYS: Record<Topic, string[]> = {
  classes: ['classes', 'class', 'dashboard', 'courses', 'audit'],
  dates: ['dates', 'dashboard', 'courses', 'audit'],
  placement: ['placement', 'dashboard', 'audit'],
  announcements: ['announcements', 'dashboard', 'audit'],
  users: ['users', 'audit', 'me'],
  setup: ['setup', 'courses', 'audit'],
};

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
// Publishable key (sb_publishable_…); the legacy anon key is still accepted.
const SUPABASE_ANON_KEY = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY) as string | undefined;
export const realtimeConfigured = !!(SUPABASE_URL && SUPABASE_ANON_KEY);

/**
 * Listens for change notifications broadcast by the API through Supabase
 * Realtime and refetches the affected queries, so every open page reflects
 * admin edits within a second. Messages contain topic names only.
 * Without Supabase configured, queries fall back to periodic polling.
 */
export function useLiveUpdates() {
  const qc = useQueryClient();
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (!realtimeConfigured) return;
    let cancelled = false;
    let cleanup = () => {};
    // Loaded lazily so the realtime client stays out of the critical bundle.
    void import('@supabase/supabase-js').then(({ createClient }) => {
      if (cancelled) return;
      const client = createClient(SUPABASE_URL!, SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
      let wasConnected = false;
      const channel = client
        .channel(REALTIME_CHANNEL)
        .on('broadcast', { event: 'change' }, ({ payload }) => {
          const topics = ((payload as { topics?: Topic[] })?.topics ?? []).filter((t) => t in TOPIC_KEYS);
          const keys = new Set(topics.flatMap((t) => TOPIC_KEYS[t]));
          qc.invalidateQueries({ predicate: (q) => keys.has(String(q.queryKey[0])) });
        })
        .subscribe((status) => {
          const ok = status === 'SUBSCRIBED';
          setConnected(ok);
          // Catch up on anything missed while disconnected.
          if (ok && wasConnected) qc.invalidateQueries();
          if (ok) wasConnected = true;
        });
      cleanup = () => {
        void client.removeChannel(channel);
      };
    });
    return () => {
      cancelled = true;
      cleanup();
      setConnected(false);
    };
  }, [qc]);

  return connected;
}
