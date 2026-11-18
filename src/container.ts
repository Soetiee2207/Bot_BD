import type { AppConfig } from './config/env.js';
import type { Db } from './database/connection.js';
import { AdminUserRepository, AuditLogRepository, SessionRepository } from './repositories/auth.repository.js';
import { EmployeeRepository } from './repositories/employee.repository.js';
import { LeaveBalanceRepository } from './repositories/leave-balance.repository.js';
import { LeaveRequestRepository } from './repositories/leave-request.repository.js';
import { systemClock, type Clock } from './shared/clock.js';
import { AuditService } from './services/audit.service.js';
import { AuthService } from './services/auth.service.js';
import { EmployeeService } from './services/employee.service.js';
import { LeaveApprovalService } from './services/leave-approval.service.js';
import { LeaveBalanceService } from './services/leave-balance.service.js';
import { LeaveRequestService } from './services/leave-request.service.js';

export interface AppContainer {
  db: Db;
  config: AppConfig;
  clock: Clock;
  repositories: {
    employees: EmployeeRepository;
    balances: LeaveBalanceRepository;
    leaveRequests: LeaveRequestRepository;
    admins: AdminUserRepository;
    sessions: SessionRepository;
    auditLogs: AuditLogRepository;
  };
  services: {
    audit: AuditService;
    auth: AuthService;
    balances: LeaveBalanceService;
    employees: EmployeeService;
    leaveRequests: LeaveRequestService;
    approvals: LeaveApprovalService;
  };
}

export function createContainer(db: Db, config: AppConfig, clock: Clock = systemClock): AppContainer {
  const employeesRepo = new EmployeeRepository(db);
  const balancesRepo = new LeaveBalanceRepository(db);
  const leaveRequestsRepo = new LeaveRequestRepository(db);
  const adminsRepo = new AdminUserRepository(db);
  const sessionsRepo = new SessionRepository(db);
  const auditLogsRepo = new AuditLogRepository(db);

  const audit = new AuditService(auditLogsRepo, clock);
  const auth = new AuthService(db, adminsRepo, sessionsRepo, audit, clock, config.sessionTtlMs);
  const balances = new LeaveBalanceService(db, balancesRepo, employeesRepo, audit, clock);
  const employees = new EmployeeService(db, employeesRepo, balances, audit, clock);
  const leaveRequests = new LeaveRequestService(db, leaveRequestsRepo, employees, audit, clock, {
    maxRangeDays: config.maxLeaveRangeDays,
    businessTimezone: config.businessTimezone,
  });
  const approvals = new LeaveApprovalService(
    db,
    leaveRequestsRepo,
    balances,
    audit,
    clock,
    employeesRepo,
  );

  return {
    db,
    config,
    clock,
    repositories: {
      employees: employeesRepo,
      balances: balancesRepo,
      leaveRequests: leaveRequestsRepo,
      admins: adminsRepo,
      sessions: sessionsRepo,
      auditLogs: auditLogsRepo,
    },
    services: {
      audit,
      auth,
      balances,
      employees,
      leaveRequests,
      approvals,
    },
  };
}
