import { config } from '../config.js';
import type { Topic } from '../shared/constants.js';

/**
 * Tells open browsers that data changed, via Supabase Realtime broadcast.
 * Serverless functions cannot hold SSE connections, so the fan-out is
 * delegated to Supabase. Payloads carry only topic names, never records:
 * clients refetch through the permission-checked API.
 * Failures are logged and swallowed; clients also poll as a fallback.
 */
export async function notify(...topics: Topic[]) {
  const { url, key, channel } = config.supabase;
  if (!url || !key || topics.length === 0 || config.isTest) return;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 1500);
  try {
    const res = await fetch(`${url.replace(/\/$/, '')}/realtime/v1/api/broadcast`, {
      method: 'POST',
      signal: ctrl.signal,
      // Legacy keys (anon / service_role) are JWTs and also go in Authorization;
      // the newer sb_secret_/sb_publishable_ keys belong in the apikey header only.
      headers: { apikey: key, ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}), 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ topic: channel, event: 'change', payload: { topics, at: Date.now() } }] }),
    });
    if (!res.ok) console.warn(`[notify] broadcast failed: ${res.status}`);
  } catch (e) {
    console.warn('[notify] broadcast error', (e as Error).message);
  } finally {
    clearTimeout(timer);
  }
}
