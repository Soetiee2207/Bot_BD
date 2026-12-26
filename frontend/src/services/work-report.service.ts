import { apiClient } from './api.client';
import type {
  DailyWorkPlanItem,
  DailyWorkReportEntry,
  DailyWorkViewResponse,
  WorkReportDeadlineSettings,
  WorkReportEntryType,
  WorkReportTeamKey,
  WorkReportTemplate,
  WorkReportTemplateKind,
} from '@/types/work-report.types';

export const workReportService = {
  async getDaily(date?: string): Promise<DailyWorkViewResponse> {
    const res = await apiClient.get<{ data: DailyWorkViewResponse }>('/work-reports', {
      params: date ? { date } : {},
    });
    return res.data.data;
  },

  async uploadTemplate(payload: {
    templateKind: WorkReportTemplateKind;
    name?: string;
    fileName: string;
    contentBase64: string;
  }): Promise<WorkReportTemplate> {
    const res = await apiClient.post<{ data: WorkReportTemplate }>(
      '/work-reports/templates',
      payload,
    );
    return res.data.data;
  },

  async deleteTemplate(id: string): Promise<void> {
    await apiClient.delete(`/work-reports/templates/${id}`);
  },

  async createEntry(payload: {
    reportDate: string;
    teamKey: WorkReportTeamKey;
    entryType: WorkReportEntryType;
    content: string;
    adjustmentNote?: string | null;
    completionPct?: string | null;
  }): Promise<DailyWorkReportEntry> {
    const res = await apiClient.post<{ data: DailyWorkReportEntry }>(
      '/work-reports/entries',
      payload,
    );
    return res.data.data;
  },

  async updateEntry(
    id: string,
    payload: {
      teamKey?: WorkReportTeamKey;
      entryType?: WorkReportEntryType;
      content?: string;
      adjustmentNote?: string | null;
      completionPct?: string | null;
    },
  ): Promise<DailyWorkReportEntry> {
    const res = await apiClient.patch<{ data: DailyWorkReportEntry }>(
      `/work-reports/entries/${id}`,
      payload,
    );
    return res.data.data;
  },

  async deleteEntry(id: string): Promise<void> {
    await apiClient.delete(`/work-reports/entries/${id}`);
  },

  async createPlanItem(payload: {
    planDate: string;
    teamKey: WorkReportTeamKey;
    employeeCode?: string | null;
    employeeDisplayName: string;
    shiftTime?: string | null;
    task1?: string | null;
    task1Pct?: string | null;
    task2?: string | null;
    task2Pct?: string | null;
    task3?: string | null;
    task3Pct?: string | null;
    note?: string | null;
  }): Promise<DailyWorkPlanItem> {
    const res = await apiClient.post<{ data: DailyWorkPlanItem }>(
      '/work-reports/plans',
      payload,
    );
    return res.data.data;
  },

  async updatePlanItem(
    id: string,
    payload: {
      teamKey?: WorkReportTeamKey;
      employeeDisplayName?: string;
      shiftTime?: string | null;
      task1?: string | null;
      task1Pct?: string | null;
      task2?: string | null;
      task2Pct?: string | null;
      task3?: string | null;
      task3Pct?: string | null;
      note?: string | null;
    },
  ): Promise<DailyWorkPlanItem> {
    const res = await apiClient.patch<{ data: DailyWorkPlanItem }>(
      `/work-reports/plans/${id}`,
      payload,
    );
    return res.data.data;
  },

  async deletePlanItem(id: string): Promise<void> {
    await apiClient.delete(`/work-reports/plans/${id}`);
  },

  async downloadExcel(date: string, kind: WorkReportTemplateKind): Promise<Blob> {
    const res = await apiClient.get<Blob>('/work-reports/download', {
      params: { date, kind },
      responseType: 'blob',
      timeout: 60000,
    });
    return res.data;
  },

  async updateDeadlineSettings(
    payload: WorkReportDeadlineSettings,
  ): Promise<WorkReportDeadlineSettings> {
    const res = await apiClient.put<{ data: WorkReportDeadlineSettings }>(
      '/work-reports/deadline-settings',
      payload,
    );
    return res.data.data;
  },

  async triggerDeadlineAlertCheck(): Promise<{
    alertDate: string;
    deadlineTime: string;
    triggered: boolean;
    skippedReason: string | null;
    sentGroupCount: number;
    incompleteTeams: Array<{ teamKey: WorkReportTeamKey; teamLabel: string }>;
  }> {
    const res = await apiClient.post<{
      data: {
        alertDate: string;
        deadlineTime: string;
        triggered: boolean;
        skippedReason: string | null;
        sentGroupCount: number;
        incompleteTeams: Array<{ teamKey: WorkReportTeamKey; teamLabel: string }>;
      };
    }>('/work-reports/deadline-alert/check', {});
    return res.data.data;
  },
};
