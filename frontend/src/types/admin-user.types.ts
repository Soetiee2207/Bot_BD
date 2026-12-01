import type { AdminRole, AdminUser } from './auth.types';

export interface CreateAdminUserPayload {
  username: string;
  fullName: string;
  password: string;
  role: AdminRole;
  department?: string | null;
  isActive?: boolean;
}

export interface UpdateAdminUserPayload {
  fullName?: string;
  role?: AdminRole;
  department?: string | null;
  isActive?: boolean;
}

export type AdminUserRecord = AdminUser;
