import { apiClient } from './api.client';
import { downloadBlob } from '@/lib/file-utils';
import type {
  BackupFileInfo,
  BackupStatusDto,
  RetentionCleanupResult,
} from '@/types/timesheet.types';

export const backupService = {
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
