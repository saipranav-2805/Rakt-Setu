import { useEffect, useRef, useState } from 'react';

export interface SSEMessage {
  type: string;
  payload: any;
  timestamp?: string;
}

export interface UseEventSourceOptions {
  onReconnect?: () => void;
}

const RECONNECT_BACKOFF_MS = [1500, 3000, 5000];

function buildSseUrl(baseUrl: string, lastEventId: string | null): string {
  if (!lastEventId) return baseUrl;
  const separator = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${separator}lastEventId=${encodeURIComponent(lastEventId)}`;
}

/**
 * Resilient EventSource Hook for Real-Time SSE live streams (Blueprint Section 7 & 17)
 * Tracks lastEventId, reconnects with ?lastEventId=<id> on drops, and notifies onReconnect.
 */
export function useEventSource(url: string | null, options?: UseEventSourceOptions) {
  const [data, setData] = useState<SSEMessage | null>(null);
  const [connected, setConnected] = useState<boolean>(false);
  const [lastEventId, setLastEventId] = useState<string | null>(null);

  const eventSourceRef = useRef<EventSource | null>(null);
  const lastEventIdRef = useRef<string | null>(null);
  const hasConnectedRef = useRef<boolean>(false);
  const wasDisconnectedRef = useRef<boolean>(false);
  const onReconnectRef = useRef<(() => void) | undefined>(options?.onReconnect);

  useEffect(() => {
    onReconnectRef.current = options?.onReconnect;
  }, [options?.onReconnect]);

  useEffect(() => {
    if (!url) {
      setConnected(false);
      return;
    }

    let isMounted = true;
    let reconnectTimer: number | null = null;
    let reconnectAttempt = 0;

    hasConnectedRef.current = false;
    wasDisconnectedRef.current = false;
    lastEventIdRef.current = null;
    setLastEventId(null);

    const clearReconnectTimer = () => {
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const connect = () => {
      if (!isMounted) return;
      clearReconnectTimer();

      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }

      const targetUrl = buildSseUrl(url, lastEventIdRef.current);
      const es = new EventSource(targetUrl);
      eventSourceRef.current = es;

      es.onopen = () => {
        if (!isMounted) return;
        reconnectAttempt = 0;
        setConnected(true);

        if (hasConnectedRef.current && wasDisconnectedRef.current) {
          wasDisconnectedRef.current = false;
          onReconnectRef.current?.();
        }
        hasConnectedRef.current = true;
      };

      es.onmessage = (event) => {
        if (!isMounted) return;
        if (event.lastEventId) {
          lastEventIdRef.current = event.lastEventId;
          setLastEventId(event.lastEventId);
        }
        try {
          const parsed = JSON.parse(event.data);
          setData(parsed);
        } catch (err) {
          console.error('[SSE Hook] Failed to parse message', err);
        }
      };

      es.onerror = () => {
        if (!isMounted) return;
        setConnected(false);
        if (hasConnectedRef.current) {
          wasDisconnectedRef.current = true;
        }

        // Close and schedule controlled reconnect with ?lastEventId=<id>
        // so proxy drops (502/503/CLOSED) recover cleanly without missing frames.
        es.close();
        if (eventSourceRef.current === es) {
          eventSourceRef.current = null;
        }

        const delay =
          RECONNECT_BACKOFF_MS[Math.min(reconnectAttempt, RECONNECT_BACKOFF_MS.length - 1)];
        reconnectAttempt += 1;
        reconnectTimer = window.setTimeout(connect, delay);
      };
    };

    connect();

    return () => {
      isMounted = false;
      clearReconnectTimer();
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
    };
  }, [url]);

  return { data, connected, lastEventId };
}
