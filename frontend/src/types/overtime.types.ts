export interface OvertimeRecordItem {
  id: string;
  employeeId: string;
  employee: {
    id: string;
    employeeCode: string;
    fullName: string;
    teamName: string | null;
  } | null;
  workDate: string;
  startTime: string | null;
  endTime: string | null;
  hours: number;
  workDescription: string;
  source: 'ZALO' | 'ADMIN';
  createdAt: string;
}

export interface CompHourTransactionItem {
  id: string;
  employeeId: string;
  deltaHours: number;
  reason: string;
  refOvertimeId: string | null;
  refLeaveRequestId: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface EmployeeCompHourDetail {
  summary: {
    employeeId: string;
    availableHours: number;
    pendingHours: number;
    usableHours: number;
  };
  transactions: CompHourTransactionItem[];
}
