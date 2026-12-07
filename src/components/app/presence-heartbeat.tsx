'use client';
import { useEffect } from 'react';
import { createClient } from '@/lib/supabase/client';
import { isMissingFeature } from '@/lib/presence';

const PING_EVERY_MS = 60_000;
const IDLE_AFTER_MS = 10 * 60_000;

/** Records time on the platform: one tiny call a minute while the tab is visible and used. */
export function PresenceHeartbeat() {
  useEffect(() => {
    const supabase = createClient();
    let lastActivity = Date.now();
    let lastPing = 0;
    let disabled = false;

    const ping = () => {
      if (disabled || document.visibilityState !== 'visible') return;
      if (Date.now() - lastActivity > IDLE_AFTER_MS) return;
      if (Date.now() - lastPing < PING_EVERY_MS / 2) return;
      lastPing = Date.now();
      void supabase.rpc('presence_ping').then(({ error }) => {
        if (isMissingFeature(error)) disabled = true;
      }, () => undefined);
    };
    const onActivity = () => { lastActivity = Date.now(); };
    const onVisible = () => { if (document.visibilityState === 'visible') { lastActivity = Date.now(); ping(); } };

    const events = ['pointerdown', 'keydown', 'scroll', 'touchstart', 'mousemove'] as const;
    for (const e of events) window.addEventListener(e, onActivity, { passive: true });
    document.addEventListener('visibilitychange', onVisible);
    ping();
    const timer = window.setInterval(ping, PING_EVERY_MS);
    return () => {
      window.clearInterval(timer);
      for (const e of events) window.removeEventListener(e, onActivity);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
  return null;
}
