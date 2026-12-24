import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { toast } from 'sonner';
import {
  normalizeApiError,
  setCsrfToken,
  setUnauthorizedHandler,
} from '@/services/api.client';
import { authService } from '@/services/auth.service';
import type { AdminUser, AuthStatus, ChangePasswordRequest, LoginRequest } from '@/types/auth.types';

export interface AuthContextValue {
  user: AdminUser | null;
  status: AuthStatus;
  sessionError: string | null;
  login: (credentials: LoginRequest) => Promise<void>;
  logout: () => Promise<void>;
  changePassword: (payload: ChangePasswordRequest) => Promise<void>;
  refreshSession: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AdminUser | null>(null);
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [sessionError, setSessionError] = useState<string | null>(null);

  const clearAuthState = useCallback(() => {
    setUser(null);
    setCsrfToken(null);
    setStatus('unauthenticated');
  }, []);

  const refreshSession = useCallback(async () => {
    setStatus('loading');
    setSessionError(null);
    try {
      const data = await authService.me();
      setUser(data.user);
      setCsrfToken(data.csrfToken);
      setStatus('authenticated');
    } catch (error) {
      const normalized = normalizeApiError(error);
      clearAuthState();
      if (normalized.status !== 401) {
        setSessionError(normalized.message);
      }
    }
  }, [clearAuthState]);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  useEffect(() => {
    setUnauthorizedHandler((code) => {
      window.dispatchEvent(new CustomEvent('hrmb:session-expired', { detail: { code } }));
      clearAuthState();
      if (code === 'SESSION_EXPIRED') {
        toast.error('Phiên đăng nhập đã hết hạn. Bản nháp đã được lưu tạm trên trình duyệt.');
      } else {
        toast.error('Phiên làm việc không hợp lệ. Vui lòng đăng nhập lại.');
      }
    });
    return () => {
      setUnauthorizedHandler(null);
    };
  }, [clearAuthState]);

  const login = useCallback(async (credentials: LoginRequest) => {
    const data = await authService.login(credentials);
    setUser(data.user);
    setCsrfToken(data.csrfToken);
    setSessionError(null);
    setStatus('authenticated');
  }, []);

  const logout = useCallback(async () => {
    try {
      await authService.logout();
      clearAuthState();
    } catch (error) {
      const normalized = normalizeApiError(error);
      if (normalized.status === 401) {
        clearAuthState();
        return;
      }
      toast.error(normalized.message);
      throw error;
    }
  }, [clearAuthState]);

  const changePassword = useCallback(
    async (payload: ChangePasswordRequest) => {
      const result = await authService.changePassword(payload);
      if (result.requiresRelogin) {
        clearAuthState();
      }
    },
    [clearAuthState]
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      status,
      sessionError,
      login,
      logout,
      changePassword,
      refreshSession,
    }),
    [user, status, sessionError, login, logout, changePassword, refreshSession]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
