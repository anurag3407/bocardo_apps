import { useEffect, useRef, useState } from 'react';
import { supabase } from '../auth/supabase';

type Handler = (event: string, payload: Record<string, unknown>) => void;

interface Options {
  /**
   * Runs each time the channel (re)subscribes. Broadcasts sent while it was down are lost,
   * so screens refetch here to catch up.
   */
  onSubscribed?: () => void;
}

/**
 * Subscribes to a private Supabase broadcast channel (`order:<id>`, `rider:<id>` …).
 * Topic access is enforced by RLS on realtime.messages. Screens should also poll as a
 * fallback, since realtime is best-effort on mobile networks.
 *
 * Returns whether the channel is currently subscribed. Use `pollWhileRealtime` to poll slowly
 * while it is, and at the normal rate whenever it is not.
 */
export function useRealtime(topic: string | null | undefined, onMessage: Handler, options: Options = {}): boolean {
  const handler = useRef(onMessage);
  const onSubscribed = useRef(options.onSubscribed);
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    handler.current = onMessage;
    onSubscribed.current = options.onSubscribed;
  });

  useEffect(() => {
    // the previous topic's cleanup already reset `connected`
    if (!topic) return;
    let cancelled = false;
    let channel: ReturnType<typeof supabase.channel> | null = null;

    (async () => {
      const { data } = await supabase.auth.getSession();
      if (cancelled || !data.session) return;
      await supabase.realtime.setAuth(data.session.access_token);
      channel = supabase
        .channel(topic, { config: { private: true } })
        .on('broadcast', { event: '*' }, (msg) => handler.current(msg.event, (msg.payload ?? {}) as Record<string, unknown>))
        .subscribe((status) => {
          if (cancelled) return;
          const up = status === 'SUBSCRIBED';
          setConnected(up);
          if (up) onSubscribed.current?.();
        });
    })();

    return () => {
      cancelled = true;
      setConnected(false);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [topic]);

  return connected;
}

/**
 * Poll interval for data that realtime also pushes: `fallbackMs` while the channel is down,
 * `connectedMs` while it is up (a safety net for a lost broadcast, not the main path).
 */
export function pollWhileRealtime(connected: boolean, fallbackMs: number, connectedMs: number) {
  return connected ? connectedMs : fallbackMs;
}
