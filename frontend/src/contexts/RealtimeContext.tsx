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
  | 'zalo'
  | 'admin_users'
  | 'reports';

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
  notifyLocalMutation: (topics: readonly RealtimeTopic[]) => void;
}

const FALLBACK_POLL_INTERVAL_MS = 10_000;
const SSE_RETRY_DELAY_MS = 15_000;
const SSE_STALE_TIMEOUT_MS = 45_000;
const CATCH_UP_THROTTLE_MS = 2_000;
const LOCAL_MUTATION_EVENT = 'hrmb:local-mutation';

export function emitLocalMutation(topics: readonly RealtimeTopic[]): void {
  if (typeof window === 'undefined' || topics.length === 0) return;
  window.dispatchEvent(
    new CustomEvent<{ topics: readonly RealtimeTopic[] }>(LOCAL_MUTATION_EVENT, {
      detail: { topics },
    }),
  );
}

const RealtimeContext = createContext<RealtimeContextValue>({
  versions: {},
  connected: true,
  lastSyncedAt: null,
  syncing: false,
  syncNow: async () => {},
  notifyLocalMutation: () => {},
});

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const [versions, setVersions] = useState<Partial<Record<RealtimeTopic, number>>>({});
  const [connected, setConnected] = useState(true);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);
  const sseConnectedRef = useRef(false);
  const lastSseActivityRef = useRef(0);
  const lastCatchUpRef = useRef(0);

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
    async (force = false, bypassSse = false) => {
      if (inFlightRef.current) return;
      if (!force && typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
      if (!force && !bypassSse && sseConnectedRef.current) return;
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

  const notifyLocalMutation = useCallback((topics: readonly RealtimeTopic[]) => {
    emitLocalMutation(topics);
  }, []);

  const syncNow = useCallback(async () => {
    await pollOnce(true, true);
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
          lastSseActivityRef.current = Date.now();
          consecutiveSseErrors = 0;
          if (mountedRef.current) setConnected(true);
        };
        es.addEventListener('version', (evt) => {
          lastSseActivityRef.current = Date.now();
          try {
            const parsed = JSON.parse((evt as MessageEvent<string>).data) as RealtimeVersionPayload;
            applyPayload(parsed);
          } catch {
            // ignore malformed event frame
          }
        });
        es.addEventListener('ping', () => {
          lastSseActivityRef.current = Date.now();
          if (mountedRef.current) setConnected(true);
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

    const catchUpPoll = () => {
      const now = Date.now();
      if (now - lastCatchUpRef.current < CATCH_UP_THROTTLE_MS) return;
      lastCatchUpRef.current = now;
      void pollOnce(false, true);
    };

    void pollOnce(true, true);
    connectSse();

    const timer = window.setInterval(() => {
      const isVisible = typeof document === 'undefined' || document.visibilityState === 'visible';
      if (sseConnectedRef.current) {
        if (isVisible && Date.now() - lastSseActivityRef.current > SSE_STALE_TIMEOUT_MS) {
          sseConnectedRef.current = false;
          if (es) {
            es.close();
            es = null;
          }
          void pollOnce(false, true);
          connectSse();
        }
        return;
      }
      void pollOnce(false);
    }, FALLBACK_POLL_INTERVAL_MS);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        catchUpPoll();
        if (!sseConnectedRef.current) connectSse();
      }
    };
    const handleFocus = () => {
      catchUpPoll();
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
    () => ({ versions, connected, lastSyncedAt, syncing, syncNow, notifyLocalMutation }),
    [versions, connected, lastSyncedAt, syncing, syncNow, notifyLocalMutation],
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

  // Support instant same-tab refresh after local mutations even if SSE is delayed/dropped
  useEffect(() => {
    const subscribed = topicsKey ? (topicsKey.split(',') as RealtimeTopic[]) : [];
    if (subscribed.length === 0) return;
    const subscribedSet = new Set<RealtimeTopic>(subscribed);

    const handler = (evt: Event) => {
      const detail = (evt as CustomEvent<{ topics?: readonly RealtimeTopic[] }>).detail;
      if (!detail?.topics?.some((t) => subscribedSet.has(t))) return;
      scheduleRefresh();
    };
    window.addEventListener(LOCAL_MUTATION_EVENT, handler);
    return () => {
      window.removeEventListener(LOCAL_MUTATION_EVENT, handler);
    };
  }, [topicsKey, scheduleRefresh]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);
}
