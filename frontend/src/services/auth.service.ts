import { apiClient } from './api.client';
import type {
  AuthSessionData,
  AuthSuccessResponse,
  ChangePasswordRequest,
  ChangePasswordResult,
  LoginRequest,
} from '../types/auth.types';

export const authService = {
  async login(payload: LoginRequest): Promise<AuthSessionData> {
    const response = await apiClient.post<AuthSuccessResponse<AuthSessionData>>(
      '/auth/login',
      payload
    );
    return response.data.data;
  },

  async logout(): Promise<{ loggedOut: boolean }> {
    const response = await apiClient.post<AuthSuccessResponse<{ loggedOut: boolean }>>(
      '/auth/logout'
    );
    return response.data.data;
  },

  async me(): Promise<AuthSessionData> {
    const response = await apiClient.get<AuthSuccessResponse<AuthSessionData>>('/auth/me');
    return response.data.data;
  },

  async changePassword(payload: ChangePasswordRequest): Promise<ChangePasswordResult> {
    const response = await apiClient.post<AuthSuccessResponse<ChangePasswordResult>>(
      '/auth/change-password',
      payload
    );
    return response.data.data;
  },
};
