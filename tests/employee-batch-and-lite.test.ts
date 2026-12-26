import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src/database/connection.js';
import { runMigrations } from '../src/database/migrations/index.js';
import { wrapSqliteDb } from '../src/database/async-db.js';
import { LeaveBalanceRepository } from '../src/repositories/leave-balance.repository.js';
import { EmployeeRepository } from '../src/repositories/employee.repository.js';
import { presentEmployee } from '../src/controllers/presenters.js';

describe('employee batching, lite presenter & meal flags', () => {
  it('batch-fetches leave balance summaries and employee maps without N+1', async () => {
    const raw = openDatabase(':memory:');
    runMigrations(raw);
    const db = wrapSqliteDb(raw);
    const empRepo = new EmployeeRepository(db);
    const balRepo = new LeaveBalanceRepository(db);
    const now = new Date().toISOString();

    await empRepo.insert({
      id: 'e1',
      employeeCode: '2001',
      fullName: 'Nguyen Van A',
      department: 'BD',
      position: 'Lai may',
      teamName: 'To May',
      canRegisterZalo: false,
      phone: null,
      zaloUserId: null,
      isActive: true,
      includeInLunch: false,
      includeInDinner: true,
      createdAt: now,
      updatedAt: now,
    });
    await empRepo.insert({
      id: 'e2',
      employeeCode: '2002',
      fullName: 'Tran Thi B',
      department: 'BD',
      position: 'Canh quan',
      teamName: 'To Canh quan',
      canRegisterZalo: false,
      phone: null,
      zaloUserId: null,
      isActive: true,
      includeInLunch: true,
      includeInDinner: false,
      createdAt: now,
      updatedAt: now,
    });

    await balRepo.insertConfig({
      id: 'b1',
      employeeId: 'e1',
      year: 2026,
      annualLimitUnits: 24,
      monthlyLimitUnits: 4,
      createdAt: now,
      updatedAt: now,
    });
    await balRepo.insertConfig({
      id: 'b2',
      employeeId: 'e2',
      year: 2026,
      annualLimitUnits: 30,
      monthlyLimitUnits: 4,
      createdAt: now,
      updatedAt: now,
    });

    const empMap = await empRepo.findByIds(['e1', 'e2', 'missing']);
    expect(empMap.size).toBe(2);
    expect(empMap.get('e1')?.includeInLunch).toBe(false);
    expect(empMap.get('e1')?.includeInDinner).toBe(true);

    const presented = presentEmployee(empMap.get('e1')!);
    expect(presented.includeInLunch).toBe(false);
    expect(presented.includeInDinner).toBe(true);

    const summariesMap = await balRepo.listSummariesByEmployeeIds(['e1', 'e2', 'missing']);
    expect(summariesMap.get('e1')?.[0]?.annualLimitUnits).toBe(24);
    expect(summariesMap.get('e2')?.[0]?.annualLimitUnits).toBe(30);
    expect(summariesMap.get('missing')).toBeUndefined();

    await db.close();
  });
});
