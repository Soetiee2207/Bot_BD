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

describe('EmployeeNameResolver', () => {
  it('supports backward-compatible exact employeeCode match (case-insensitive)', () => {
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

  it('matches exact accented names regardless of case, spacing, or honorific prefix', () => {
    const res1 = resolveEmployeeName('  bÙI   tHị  hƯƠnG ', BD_EMPLOYEES);
    expect(res1.status).toBe('MATCHED');
    if (res1.status === 'MATCHED') {
      expect(res1.matchType).toBe('EXACT_ACCENT');
      expect(res1.employee.employeeCode).toBe('2028');
    }

    const res2 = resolveEmployeeName('C. Nguyễn Thị Chinh', BD_EMPLOYEES);
    expect(res2.status).toBe('MATCHED');
    if (res2.status === 'MATCHED') {
      expect(res2.employee.employeeCode).toBe('3012');
    }

    // Old vs new Vietnamese tone placement on Thúy / Thuý and Thủy / Thuỷ
    const resThuy1 = resolveEmployeeName('Nguyễn Thị Thúy', BD_EMPLOYEES);
    expect(resThuy1.status).toBe('MATCHED');
    if (resThuy1.status === 'MATCHED') {
      expect(resThuy1.matchType).toBe('EXACT_ACCENT');
      expect(resThuy1.employee.employeeCode).toBe('2041');
    }
  });

  it('matches unaccented full names and uses accents/team to disambiguate Lê vs Lệ', () => {
    const res = resolveEmployeeName('lo ba luat', BD_EMPLOYEES);
    expect(res.status).toBe('MATCHED');
    if (res.status === 'MATCHED') {
      expect(res.matchType).toBe('EXACT_ASCII');
      expect(res.employee.employeeCode).toBe('2031');
    }

    // Accented exact distinguishes Lê vs Lệ cleanly
    const leExact = resolveEmployeeName('Nguyễn Thị Lệ', BD_EMPLOYEES);
    expect(leExact.status).toBe('MATCHED');
    if (leExact.status === 'MATCHED') expect(leExact.employee.employeeCode).toBe('2021');

    // Unaccented "nguyen thi le" without team is ambiguous
    const leAmbiguous = resolveEmployeeName('nguyen thi le', BD_EMPLOYEES);
    expect(leAmbiguous.status).toBe('AMBIGUOUS');

    // With sender team "Tổ Máy" -> Nguyễn Thị Lê (2035)
    const leTeam = resolveEmployeeName('nguyen thi le', BD_EMPLOYEES, { senderTeamName: 'Tổ Máy' });
    expect(leTeam.status).toBe('MATCHED');
    if (leTeam.status === 'MATCHED') expect(leTeam.employee.employeeCode).toBe('2035');
  });

  it('matches ordered subset names (missing middle name, A/B suffix, honorifics)', () => {
    const res1 = resolveEmployeeName('bui huong', BD_EMPLOYEES);
    expect(res1.status).toBe('MATCHED');
    if (res1.status === 'MATCHED') {
      expect(res1.matchType).toBe('SUBSET');
      expect(res1.employee.employeeCode).toBe('2028');
    }

    const res2 = resolveEmployeeName('mai huong', BD_EMPLOYEES);
    expect(res2.status).toBe('MATCHED');
    if (res2.status === 'MATCHED') expect(res2.employee.employeeCode).toBe('2045');

    const res3 = resolveEmployeeName('Thơm A', BD_EMPLOYEES);
    expect(res3.status).toBe('MATCHED');
    if (res3.status === 'MATCHED') expect(res3.employee.employeeCode).toBe('2027');

    const res4 = resolveEmployeeName('a. cong', BD_EMPLOYEES);
    expect(res4.status).toBe('MATCHED');
    if (res4.status === 'MATCHED') expect(res4.employee.employeeCode).toBe('2025');
  });

  it('handles real BD duplicate given names safely with senderTeamName and AMBIGUOUS', () => {
    // hương: Tổ Phun tưới -> Lê Thị Hương; Tổ Máy: plain "Hương" -> Bùi Thị Hương (2028), "bà Hương"/"Hương bunker" -> Hoàng Thị Mai Hương (2045)
    const huongPhunTuoi = resolveEmployeeName('Hương', BD_EMPLOYEES, {
      senderTeamName: 'Tổ Phun tưới & BVTV',
    });
    expect(huongPhunTuoi.status).toBe('MATCHED');
    if (huongPhunTuoi.status === 'MATCHED') expect(huongPhunTuoi.employee.employeeCode).toBe('2006');

    const huongToMay = resolveEmployeeName('Hương', BD_EMPLOYEES, { senderTeamName: 'Tổ Máy' });
    expect(huongToMay.status).toBe('MATCHED');
    if (huongToMay.status === 'MATCHED') expect(huongToMay.employee.employeeCode).toBe('2028');

    const baHuongToMay = resolveEmployeeName('bà Hương', BD_EMPLOYEES, { senderTeamName: 'Tổ Máy' });
    expect(baHuongToMay.status).toBe('MATCHED');
    if (baHuongToMay.status === 'MATCHED') expect(baHuongToMay.employee.employeeCode).toBe('2045');

    const huongBunkerToMay = resolveEmployeeName('Hương bunker', BD_EMPLOYEES, { senderTeamName: 'Tổ Máy' });
    expect(huongBunkerToMay.status).toBe('MATCHED');
    if (huongBunkerToMay.status === 'MATCHED') expect(huongBunkerToMay.employee.employeeCode).toBe('2045');

    // hung: accented Hưng vs Hùng -> matched; unaccented hung -> AMBIGUOUS
    const hungSac = resolveEmployeeName('Hưng', BD_EMPLOYEES, { senderTeamName: 'Tổ Máy' });
    expect(hungSac.status).toBe('MATCHED');
    if (hungSac.status === 'MATCHED') expect(hungSac.employee.employeeCode).toBe('2040');

    const hungUnaccented = resolveEmployeeName('hung', BD_EMPLOYEES, { senderTeamName: 'Tổ Máy' });
    expect(hungUnaccented.status).toBe('AMBIGUOUS');

    // ly: Tổ Máy / Tổ Lái Máy -> Lương Thị Lý; Tổ Phun tưới -> AMBIGUOUS (with distinct full-name hints)
    const lyToMay = resolveEmployeeName('Lý', BD_EMPLOYEES, { senderTeamName: 'Tổ Máy' });
    expect(lyToMay.status).toBe('MATCHED');
    if (lyToMay.status === 'MATCHED') expect(lyToMay.employee.employeeCode).toBe('2044');

    const lyToLaiMay = resolveEmployeeName('C. Lý', BD_EMPLOYEES, { senderTeamName: 'Tổ Lái Máy' });
    expect(lyToLaiMay.status).toBe('MATCHED');
    if (lyToLaiMay.status === 'MATCHED') expect(lyToLaiMay.employee.employeeCode).toBe('2044');

    const lyPhunTuoi = resolveEmployeeName('Lý', BD_EMPLOYEES, { senderTeamName: 'Tổ Phun tưới & BVTV' });
    expect(lyPhunTuoi.status).toBe('AMBIGUOUS');
    if (lyPhunTuoi.status === 'AMBIGUOUS') {
      expect(lyPhunTuoi.message).toContain('Nguyễn Thị Lý hoặc Nguyễn Văn Lý');
    }

    // thuy: unique per team -> matches per team, AMBIGUOUS without team
    const thuyCanhQuan = resolveEmployeeName('thuy', BD_EMPLOYEES, { senderTeamName: 'Tổ Cảnh quan' });
    expect(thuyCanhQuan.status).toBe('MATCHED');
    if (thuyCanhQuan.status === 'MATCHED') expect(thuyCanhQuan.employee.employeeCode).toBe('2018');

    const thuyNoTeam = resolveEmployeeName('thuy', BD_EMPLOYEES);
    expect(thuyNoTeam.status).toBe('AMBIGUOUS');

    // thom without A/B -> AMBIGUOUS
    const thomAmbiguous = resolveEmployeeName('Thơm', BD_EMPLOYEES, { senderTeamName: 'Tổ Máy' });
    expect(thomAmbiguous.status).toBe('AMBIGUOUS');

    // nga in Tổ Máy -> AMBIGUOUS
    const ngaAmbiguous = resolveEmployeeName('Nga', BD_EMPLOYEES, { senderTeamName: 'Tổ Máy' });
    expect(ngaAmbiguous.status).toBe('AMBIGUOUS');
  });

  it('fuzzy matches minor typos and rejects / suggests on unknown names', () => {
    const f1 = resolveEmployeeName('nguyne thi chinh', BD_EMPLOYEES);
    expect(f1.status).toBe('MATCHED');
    if (f1.status === 'MATCHED') {
      expect(f1.matchType).toBe('FUZZY');
      expect(f1.employee.employeeCode).toBe('3012');
    }

    const f2 = resolveEmployeeName('hoag van thiet', BD_EMPLOYEES);
    expect(f2.status).toBe('MATCHED');
    if (f2.status === 'MATCHED') {
      expect(f2.employee.employeeCode).toBe('2030');
    }

    const f3 = resolveEmployeeName('do thi thuyy', BD_EMPLOYEES);
    expect(f3.status).toBe('MATCHED');
    if (f3.status === 'MATCHED') {
      expect(f3.employee.employeeCode).toBe('2018');
    }

    // Inactive employee must be ignored when activeOnly=true (default)
    const inactive = resolveEmployeeName('Nguyễn Văn Nghỉ Việc', BD_EMPLOYEES);
    expect(inactive.status).toBe('NOT_FOUND');

    // Close unknown typo below fuzzy threshold gives suggestions (0.55 <= sim < 0.78)
    const unknownNear = resolveEmployeeName('Nguyen Anh Chinhh', BD_EMPLOYEES);
    expect(unknownNear.status).toBe('NOT_FOUND');
    if (unknownNear.status === 'NOT_FOUND') {
      expect(unknownNear.message).toContain('❌ Không nhận dạng được nhân viên');
      expect(unknownNear.suggestions.length).toBeGreaterThan(0);
      expect(unknownNear.suggestions.some((s) => s.employeeCode === '3012')).toBe(true);
    }

    const completelyUnknown = resolveEmployeeName('XYZ Không Tồn Tại', BD_EMPLOYEES);
    expect(completelyUnknown.status).toBe('NOT_FOUND');
    if (completelyUnknown.status === 'NOT_FOUND') {
      expect(completelyUnknown.suggestions).toEqual([]);
    }
  });

  it('never fuzzy-matches a different Vietnamese given name (e.g. "Nguyễn Văn Sang" must not match "Nguyễn Văn Tùng" or "Nguyễn Văn Giang")', () => {
    const pool: Employee[] = [
      makeEmployee('2051', 'Nguyễn Minh Sang', 'Tổ Máy'),
      makeEmployee('2047', 'Nguyễn Văn Tùng', 'Tổ Máy'),
      makeEmployee('2004', 'Nguyễn Văn Giang', 'Tổ Cảnh quan'),
    ];

    const res = resolveEmployeeName('Nguyễn Văn sang', pool, { senderTeamName: 'Tổ Máy' });
    expect(res.status).toBe('NOT_FOUND');
    if (res.status === 'NOT_FOUND') {
      expect(res.suggestions[0]?.employeeCode).toBe('2051');
      expect(res.suggestions[0]?.fullName).toBe('Nguyễn Minh Sang');
    }
  });
});
