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

const POLL_INTERVAL_MS = 4000;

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

  const pollOnce = useCallback(async (force = false) => {
    if (inFlightRef.current) return;
    if (!force && typeof document !== 'undefined' && document.visibilityState !== 'visible') {
      return;
    }
    inFlightRef.current = true;
    if (force) setSyncing(true);
    try {
      const res = await apiClient.get<{ data: RealtimeVersionPayload }>('/realtime/version', {
        timeout: 10000,
      });
      if (!mountedRef.current) return;
      const payload = res.data?.data;
      if (payload?.versions) {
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
      }
    } catch {
      if (!mountedRef.current) return;
      setConnected(false);
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current && force) setSyncing(false);
    }
  }, []);

  const syncNow = useCallback(async () => {
    // Also bump a synthetic refresh event via pollOnce + window event so current page refreshes immediately
    await pollOnce(true);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('hrmb:manual-sync'));
    }
  }, [pollOnce]);

  useEffect(() => {
    mountedRef.current = true;
    void pollOnce(true);

    const timer = window.setInterval(() => {
      void pollOnce(false);
    }, POLL_INTERVAL_MS);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void pollOnce(false);
      }
    };
    const handleFocus = () => {
      void pollOnce(false);
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);

    return () => {
      mountedRef.current = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
    };
  }, [pollOnce]);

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
