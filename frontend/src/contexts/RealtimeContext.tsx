import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { apiClient } from '@/services/api.client';

export type RealtimeTopic =
  | 'leave_requests'
  | 'work_schedules'
  | 'timesheets'
  | 'overtime'
  | 'work_reports'
  | 'employees'
  | 'leave_ledger'
  | 'shift_rules'
  | 'zalo';

export interface RealtimeVersionPayload {
  versions: Record<RealtimeTopic, number>;
  updatedAt: string;
}

interface RealtimeContextValue {
  versions: Partial<Record<RealtimeTopic, number>>;
  connected: boolean;
  lastSyncedAt: string | null;
  syncing: boolean;
  syncNow: () => Promise<void>;
}

const FALLBACK_POLL_INTERVAL_MS = 10_000;
const SSE_RETRY_DELAY_MS = 15_000;

const RealtimeContext = createContext<RealtimeContextValue>({
  versions: {},
  connected: true,
  lastSyncedAt: null,
  syncing: false,
  syncNow: async () => {},
});

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const [versions, setVersions] = useState<Partial<Record<RealtimeTopic, number>>>({});
  const [connected, setConnected] = useState(true);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);
  const sseConnectedRef = useRef(false);

  const applyPayload = useCallback((payload: RealtimeVersionPayload | undefined) => {
    if (!mountedRef.current || !payload?.versions) return;
    setVersions((prev) => {
      let changed = false;
      for (const key of Object.keys(payload.versions) as RealtimeTopic[]) {
        if (prev[key] !== payload.versions[key]) {
          changed = true;
          break;
        }
      }
      return changed ? payload.versions : prev;
    });
    setConnected(true);
    setLastSyncedAt(new Date().toISOString());
  }, []);

  const pollOnce = useCallback(
    async (force = false) => {
      if (inFlightRef.current) return;
      if (!force && typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
      if (!force && sseConnectedRef.current) return;
      inFlightRef.current = true;
      if (force) setSyncing(true);
      try {
        const res = await apiClient.get<{ data: RealtimeVersionPayload }>('/realtime/version', {
          timeout: 12000,
        });
        applyPayload(res.data?.data);
      } catch {
        if (!mountedRef.current) return;
        setConnected(false);
      } finally {
        inFlightRef.current = false;
        if (mountedRef.current && force) setSyncing(false);
      }
    },
    [applyPayload],
  );

  const syncNow = useCallback(async () => {
    await pollOnce(true);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('hrmb:manual-sync'));
    }
  }, [pollOnce]);

  useEffect(() => {
    mountedRef.current = true;
    const baseUrl = (import.meta.env.VITE_API_BASE_URL ?? '/api').replace(/\/+$/, '');
    let es: EventSource | null = null;
    let sseRetryTimer: number | null = null;
    let consecutiveSseErrors = 0;

    const connectSse = () => {
      if (!mountedRef.current || typeof EventSource === 'undefined') return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      if (es) {
        es.close();
        es = null;
      }
      try {
        es = new EventSource(`${baseUrl}/realtime/stream`, { withCredentials: true });
        es.onopen = () => {
          sseConnectedRef.current = true;
          consecutiveSseErrors = 0;
          if (mountedRef.current) setConnected(true);
        };
        es.addEventListener('version', (evt) => {
          try {
            const parsed = JSON.parse((evt as MessageEvent<string>).data) as RealtimeVersionPayload;
            applyPayload(parsed);
          } catch {
            // ignore malformed event frame
          }
        });
        es.onerror = () => {
          sseConnectedRef.current = false;
          consecutiveSseErrors += 1;
          if (es) {
            es.close();
            es = null;
          }
          if (mountedRef.current) {
            // Fall back to polling and retry SSE with gentle backoff
            void pollOnce(false);
            if (sseRetryTimer !== null) window.clearTimeout(sseRetryTimer);
            const delay = Math.min(SSE_RETRY_DELAY_MS * consecutiveSseErrors, 60_000);
            sseRetryTimer = window.setTimeout(connectSse, delay);
          }
        };
      } catch {
        sseConnectedRef.current = false;
      }
    };

    void pollOnce(true);
    connectSse();

    const timer = window.setInterval(() => {
      if (!sseConnectedRef.current) {
        void pollOnce(false);
      }
    }, FALLBACK_POLL_INTERVAL_MS);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void pollOnce(false);
        if (!sseConnectedRef.current) connectSse();
      }
    };
    const handleFocus = () => {
      void pollOnce(false);
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);

    return () => {
      mountedRef.current = false;
      sseConnectedRef.current = false;
      window.clearInterval(timer);
      if (sseRetryTimer !== null) window.clearTimeout(sseRetryTimer);
      if (es) es.close();
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
    };
  }, [applyPayload, pollOnce]);

  const value = useMemo<RealtimeContextValue>(
    () => ({ versions, connected, lastSyncedAt, syncing, syncNow }),
    [versions, connected, lastSyncedAt, syncing, syncNow],
  );

  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

export function useRealtimeStatus(): RealtimeContextValue {
  return useContext(RealtimeContext);
}

/**
 * Triggers `onRefresh` silently (with debounce) whenever any subscribed topic's
 * server version increments, or when the user clicks the Header "Trực tiếp" pill.
 * If `paused` is true (e.g. a modal/form is open), the refresh is deferred until
 * `paused` becomes false.
 */
export function useRealtimeRefresh(
  topics: readonly RealtimeTopic[],
  onRefresh: () => void | Promise<void>,
  options?: { paused?: boolean; debounceMs?: number },
): void {
  const { versions } = useContext(RealtimeContext);
  const paused = Boolean(options?.paused);
  const debounceMs = options?.debounceMs ?? 300;

  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;

  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const baselineRef = useRef<Partial<Record<RealtimeTopic, number>> | null>(null);
  const pendingRef = useRef(false);
  const timerRef = useRef<number | null>(null);

  const scheduleRefresh = useCallback(() => {
    if (pausedRef.current) {
      pendingRef.current = true;
      return;
    }
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      pendingRef.current = false;
      void onRefreshRef.current();
    }, debounceMs);
  }, [debounceMs]);

  const topicsKey = topics.join(',');

  useEffect(() => {
    const subscribed = topicsKey ? (topicsKey.split(',') as RealtimeTopic[]) : [];
    if (subscribed.length === 0) return;

    const hasServerData = subscribed.some((t) => versions[t] !== undefined);
    if (!hasServerData) return;

    if (baselineRef.current === null) {
      const initial: Partial<Record<RealtimeTopic, number>> = {};
      for (const t of subscribed) {
        initial[t] = versions[t];
      }
      baselineRef.current = initial;
      return;
    }

    let changed = false;
    for (const t of subscribed) {
      const prevVal = baselineRef.current[t];
      const nextVal = versions[t];
      if (nextVal !== undefined && nextVal !== prevVal) {
        changed = true;
        baselineRef.current[t] = nextVal;
      }
    }

    if (changed) {
      scheduleRefresh();
    }
  }, [versions, topicsKey, scheduleRefresh]);

  // Flush deferred refresh as soon as paused becomes false (e.g., modal closed)
  useEffect(() => {
    if (!paused && pendingRef.current) {
      scheduleRefresh();
    }
  }, [paused, scheduleRefresh]);

  // Support explicit manual sync from Header pill
  useEffect(() => {
    const handler = () => {
      scheduleRefresh();
    };
    window.addEventListener('hrmb:manual-sync', handler);
    return () => {
      window.removeEventListener('hrmb:manual-sync', handler);
    };
  }, [scheduleRefresh]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);
}
