import { apiClient } from './api.client';
import { downloadBlob } from '@/lib/file-utils';
import type {
  BackupFileInfo,
  BackupStatusDto,
  RetentionCleanupResult,
} from '@/types/timesheet.types';

export interface PublicTunnelStatus {
  status: 'stopped' | 'starting' | 'running' | 'error';
  publicUrl: string | null;
  targetUrl: string;
  startedAt: string | null;
  lastError: string | null;
  cloudflaredAvailable: boolean;
}

export const backupService = {
  async getDriveLink(): Promise<{
    googleDriveFolderId: string | null;
    googleDriveFolderUrl: string | null;
  }> {
    const response = await apiClient.get<{
      data: { googleDriveFolderId: string | null; googleDriveFolderUrl: string | null };
    }>('/reports/drive-link');
    return response.data.data;
  },

  async getPublicLinkStatus(): Promise<PublicTunnelStatus> {
    const response = await apiClient.get<{ data: PublicTunnelStatus }>('/reports/public-link');
    return response.data.data;
  },

  async startPublicLink(): Promise<PublicTunnelStatus> {
    const response = await apiClient.post<{ data: PublicTunnelStatus }>(
      '/reports/public-link/start',
      undefined,
      { timeout: 35_000 }
    );
    return response.data.data;
  },

  async stopPublicLink(): Promise<PublicTunnelStatus> {
    const response = await apiClient.post<{ data: PublicTunnelStatus }>(
      '/reports/public-link/stop'
    );
    return response.data.data;
  },

  async getStatus(): Promise<BackupStatusDto> {
    const response = await apiClient.get<{ data: BackupStatusDto }>('/reports/backups/status');
    return response.data.data;
  },

  async runBackupNow(): Promise<BackupFileInfo> {
    const response = await apiClient.post<{ data: BackupFileInfo }>('/reports/backups/run');
    return response.data.data;
  },

  async runCleanupNow(): Promise<RetentionCleanupResult> {
    const response = await apiClient.post<{ data: RetentionCleanupResult }>(
      '/reports/backups/cleanup'
    );
    return response.data.data;
  },

  async downloadBackup(fileName: string): Promise<void> {
    const response = await apiClient.get<Blob>(
      `/reports/backups/${encodeURIComponent(fileName)}/download`,
      { responseType: 'blob' }
    );
    downloadBlob(response.data, fileName);
  },
};
