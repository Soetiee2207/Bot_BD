import { describe, expect, it } from 'vitest';
import { resolveEmployeeName } from '../src/domain/employee-name-resolver.js';
import type { Employee } from '../src/domain/entities.js';

function makeEmployee(
  employeeCode: string,
  fullName: string,
  teamName: string,
  isActive = true,
): Employee {
  return {
    id: `emp-${employeeCode}`,
    employeeCode,
    fullName,
    department: 'Phòng Bảo Dưỡng',
    position: 'Nhân viên',
    teamName,
    canRegisterZalo: false,
    phone: null,
    zaloUserId: null,
    isActive,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

const BD_EMPLOYEES: Employee[] = [
  makeEmployee('2028', 'Bùi Thị Hương', 'Tổ Máy'),
  makeEmployee('2045', 'Hoàng Thị Mai Hương', 'Tổ Máy'),
  makeEmployee('2006', 'Lê Thị Hương', 'Tổ Phun tưới & BVTV'),
  makeEmployee('2040', 'Chu Thị Hưng', 'Tổ Máy'),
  makeEmployee('BD_NEW_03', 'Kim Việt Hùng', 'Tổ Máy'),
  makeEmployee('2044', 'Lương Thị Lý', 'Tổ Máy'),
  makeEmployee('2010', 'Nguyễn Thị Lý', 'Tổ Phun tưới & BVTV'),
  makeEmployee('2012', 'Nguyễn Văn Lý', 'Tổ Phun tưới & BVTV'),
  makeEmployee('BD_NEW_04', 'Lương Thị Nga', 'Tổ Máy'),
  makeEmployee('2029', 'Phạm Thị Nga', 'Tổ Máy'),
  makeEmployee('2035', 'Nguyễn Thị Lê', 'Tổ Máy'),
  makeEmployee('2021', 'Nguyễn Thị Lệ', 'Tổ Cảnh quan'),
  makeEmployee('2041', 'Nguyễn Thị Thuý', 'Tổ Máy'),
  makeEmployee('2002', 'Nguyễn Xuân Thuỷ', 'Tổ Phun tưới & BVTV'),
  makeEmployee('2018', 'Đỗ Thị Thủy', 'Tổ Cảnh quan'),
  makeEmployee('2027', 'Trần Thị Thơm A', 'Tổ Máy'),
  makeEmployee('BD_NEW_06', 'Trần Thị Thơm B', 'Tổ Máy'),
  makeEmployee('3012', 'Nguyễn Thị Chinh', 'Tổ Cảnh quan'),
  makeEmployee('2025', 'Lưu Văn Công', 'Tổ Máy'),
  makeEmployee('2030', 'Hoàng Văn Thiết', 'Tổ Máy'),
  makeEmployee('2031', 'Lỗ Bá Luật', 'Tổ Phun tưới & BVTV'),
  makeEmployee('2032', 'Bùi Thị Luyến', 'Tổ Phun tưới & BVTV'),
  makeEmployee('9999', 'Nguyễn Văn Nghỉ Việc', 'Tổ Máy', false),
];

describe('EmployeeNameResolver (strict full accented name or employeeCode only)', () => {
  it('supports exact employeeCode match (case-insensitive)', () => {
    const res1 = resolveEmployeeName('3012', BD_EMPLOYEES);
    expect(res1.status).toBe('MATCHED');
    if (res1.status === 'MATCHED') {
      expect(res1.matchType).toBe('CODE');
      expect(res1.employee.fullName).toBe('Nguyễn Thị Chinh');
    }

    const res2 = resolveEmployeeName('bd_new_03', BD_EMPLOYEES);
    expect(res2.status).toBe('MATCHED');
    if (res2.status === 'MATCHED') {
      expect(res2.employee.fullName).toBe('Kim Việt Hùng');
    }
  });

  it('matches exact accented full names regardless of case, spacing, or old/new tone placement', () => {
    const res1 = resolveEmployeeName('  bÙI   tHị  hƯƠnG ', BD_EMPLOYEES);
    expect(res1.status).toBe('MATCHED');
    if (res1.status === 'MATCHED') {
      expect(res1.matchType).toBe('EXACT_ACCENT');
      expect(res1.employee.employeeCode).toBe('2028');
    }

    // Distinguishes Lê vs Lệ strictly
    const le = resolveEmployeeName('Nguyễn Thị Lê', BD_EMPLOYEES);
    expect(le.status).toBe('MATCHED');
    if (le.status === 'MATCHED') expect(le.employee.employeeCode).toBe('2035');

    const leDot = resolveEmployeeName('Nguyễn Thị Lệ', BD_EMPLOYEES);
    expect(leDot.status).toBe('MATCHED');
    if (leDot.status === 'MATCHED') expect(leDot.employee.employeeCode).toBe('2021');

    // Old vs new tone placement on same syllable converges safely (Thúy <-> Thuý, Thủy <-> Thuỷ)
    const resThuy1 = resolveEmployeeName('Nguyễn Thị Thúy', BD_EMPLOYEES);
    expect(resThuy1.status).toBe('MATCHED');
    if (resThuy1.status === 'MATCHED') {
      expect(resThuy1.matchType).toBe('EXACT_ACCENT');
      expect(resThuy1.employee.employeeCode).toBe('2041');
    }

    const resThuy2 = resolveEmployeeName('Nguyễn Xuân Thủy', BD_EMPLOYEES);
    expect(resThuy2.status).toBe('MATCHED');
    if (resThuy2.status === 'MATCHED') {
      expect(resThuy2.employee.employeeCode).toBe('2002');
    }
  });

  it('strictly rejects unaccented names with helpful accented full-name + code suggestions', () => {
    const leAscii = resolveEmployeeName('nguyen thi le', BD_EMPLOYEES, {
      senderTeamName: 'Tổ Máy',
    });
    expect(leAscii.status).toBe('NOT_FOUND');
    if (leAscii.status === 'NOT_FOUND') {
      expect(leAscii.message).toContain('HỌ VÀ TÊN CÓ DẤU');
      const codes = leAscii.suggestions.map((s) => s.employeeCode);
      expect(codes).toContain('2035');
      expect(codes).toContain('2021');
    }

    const luatAscii = resolveEmployeeName('lo ba luat', BD_EMPLOYEES);
    expect(luatAscii.status).toBe('NOT_FOUND');
    if (luatAscii.status === 'NOT_FOUND') {
      expect(luatAscii.suggestions.some((s) => s.employeeCode === '2031')).toBe(true);
    }
  });

  it('strictly rejects abbreviated names, single given names, honorific prefixes, and aliases', () => {
    const rejectedQueries = [
      'Lê',
      'Lệ',
      'bùi hương',
      'a. công',
      'C. Lý',
      'C. Nguyễn Thị Chinh',
      'Hương',
      'Nga A',
      'Hương bunker',
      'Thơm A',
      'mai huong',
    ];
    for (const q of rejectedQueries) {
      const res = resolveEmployeeName(q, BD_EMPLOYEES, { senderTeamName: 'Tổ Máy' });
      expect(res.status, `Expected "${q}" to be rejected`).toBe('NOT_FOUND');
      if (res.status === 'NOT_FOUND') {
        expect(res.message).toContain('HỌ VÀ TÊN CÓ DẤU');
      }
    }
  });

  it('strictly rejects typos/fuzzy names while still returning suggestions and ignoring inactive employees', () => {
    const f1 = resolveEmployeeName('nguyne thi chinh', BD_EMPLOYEES);
    expect(f1.status).toBe('NOT_FOUND');
    if (f1.status === 'NOT_FOUND') {
      expect(f1.suggestions.some((s) => s.employeeCode === '3012')).toBe(true);
    }

    const f2 = resolveEmployeeName('do thi thuyy', BD_EMPLOYEES);
    expect(f2.status).toBe('NOT_FOUND');

    const inactive = resolveEmployeeName('Nguyễn Văn Nghỉ Việc', BD_EMPLOYEES);
    expect(inactive.status).toBe('NOT_FOUND');

    const completelyUnknown = resolveEmployeeName('XYZ Không Tồn Tại', BD_EMPLOYEES);
    expect(completelyUnknown.status).toBe('NOT_FOUND');
    if (completelyUnknown.status === 'NOT_FOUND') {
      expect(completelyUnknown.suggestions).toEqual([]);
    }
  });

  it('handles exact duplicate full accented names via senderTeamName or AMBIGUOUS asking for employeeCode', () => {
    const dupPool: Employee[] = [
      makeEmployee('4001', 'Nguyễn Văn An', 'Tổ Máy'),
      makeEmployee('4002', 'Nguyễn Văn An', 'Tổ Cảnh quan'),
    ];
    const amb = resolveEmployeeName('Nguyễn Văn An', dupPool);
    expect(amb.status).toBe('AMBIGUOUS');
    if (amb.status === 'AMBIGUOUS') {
      expect(amb.message).toContain('Mã NV');
    }

    const byTeam = resolveEmployeeName('Nguyễn Văn An', dupPool, { senderTeamName: 'Tổ Máy' });
    expect(byTeam.status).toBe('MATCHED');
    if (byTeam.status === 'MATCHED') {
      expect(byTeam.employee.employeeCode).toBe('4001');
    }
  });
});
