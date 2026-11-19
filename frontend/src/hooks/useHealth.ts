import { useEffect, useState } from 'react';
import { healthService } from '../services/health.service';
import type { BackendHealthResponse } from '../types/api.types';

export function useHealth() {
  const [data, setData] = useState<BackendHealthResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const check = async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await healthService.checkHealth();
      setData(res);
    } catch (err) {
      setError('Mất kết nối với Backend');
      setData(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void check();
    // Re-check periodically every 60 seconds
    const interval = setInterval(() => {
      void check();
    }, 60000);
    return () => clearInterval(interval);
  }, []);

  return {
    data,
    loading,
    error,
    isConnected: data?.status === 'ok' && data?.database === 'connected',
    refetch: check,
  };
}
