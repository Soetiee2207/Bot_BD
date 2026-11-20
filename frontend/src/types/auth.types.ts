export interface AdminUser {
  id: string;
  username: string;
  fullName: string;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LoginRequest {
  username: string;
  password: string;
}

export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
  confirmNewPassword: string;
}

export interface ChangePasswordResult {
  changed: boolean;
  requiresRelogin: boolean;
}

export interface AuthSessionData {
  user: AdminUser;
  csrfToken: string;
  expiresAt: string;
}

export interface AuthSuccessResponse<T> {
  data: T;
}

export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated';
