export const BD_WORK_SHIFT_CODES = [
  { code: 'HC', desc: 'Hành chính' },
  { code: 'G4.5', desc: '4h30-9h30 & 14h30-17h30' },
  { code: 'G4', desc: 'Ca gãy 4h' },
  { code: 'G5', desc: '5h00-10h00 & 15h00-18h00' },
  { code: 'G5-9', desc: '5h00-9h00 & 15h00-18h00' },
  { code: 'G3', desc: '3h00-7h00 & 15h00-18h00' },
  { code: 'G6', desc: '6h00-11h00 & 15h00-18h00' },
  { code: 'G11', desc: '4h00-9h00 & 11h00-14h00' },
  { code: 'G16', desc: '16h00-24h00' },
  { code: 'A', desc: 'Ca từ 3h00-7h00' },
  { code: 'AB', desc: 'Ca 5h00 đến hết khách' },
  { code: '1/2A', desc: 'Làm từ 4h-8h (chiều nghỉ)' },
  { code: 'CT', desc: 'Công tác' },
] as const;

export const BD_LEAVE_SHIFT_CODES = [
  { code: 'NT', desc: 'Nghỉ tuần' },
  { code: 'NP', desc: 'Nghỉ phép năm (1 ngày)' },
  { code: '1/2NP', desc: 'Nghỉ nửa ngày phép (0.5 ngày)' },
  { code: 'L', desc: 'Nghỉ lễ hưởng lương' },
  { code: '1/2L', desc: 'Làm 4h-8h (chiều nghỉ Lễ)' },
  { code: '1/2L-C', desc: 'Làm 4h-8h (chiều nghỉ Lễ)' },
  { code: 'BL', desc: 'Nghỉ bù lễ' },
  { code: 'BT', desc: 'Nghỉ bù tuần' },
  { code: 'NB-8', desc: 'Nghỉ bù 8h (1 ngày)' },
  { code: 'NB-5', desc: 'Nghỉ bù 5h' },
  { code: 'NB-4.5', desc: 'Nghỉ bù 4.5h' },
  { code: 'NB-4', desc: 'Nghỉ bù 4h' },
  { code: 'NB-3', desc: 'Nghỉ bù 3h' },
  { code: 'NB-2.5', desc: 'Nghỉ bù 2.5h' },
  { code: 'NB-2', desc: 'Nghỉ bù 2h' },
  { code: 'NB-1', desc: 'Nghỉ bù 1h' },
  { code: 'NB', desc: 'Nghỉ bù' },
  { code: 'OL', desc: 'Nghỉ không lương' },
  { code: '1/2OL', desc: 'Nghỉ không lương nửa buổi' },
  { code: 'BH', desc: 'Nghỉ bảo hiểm' },
  { code: 'TS', desc: 'Nghỉ thai sản' },
  { code: 'NỐ', desc: 'Nghỉ ốm' },
  { code: 'NCD', desc: 'Nghỉ chế độ' },
] as const;

export function getScheduleCellClass(code: string): string {
  const up = code.trim().toUpperCase().replace(/\s+/g, '');
  if (!up) return 'bg-white text-slate-400';
  if (up === 'NT' || up === '1/2NT') return 'bg-emerald-200/80 text-emerald-950 font-bold';
  if (up === 'L' || up === 'NL' || up === '1/2L' || up === '1/2L-C' || up === 'BL' || up === 'NBL') {
    return 'bg-sky-200 text-sky-950 font-bold';
  }
  if (up === 'NP' || up === 'P') return 'bg-green-600 text-white font-bold';
  if (up === '1/2NP' || up === '1/2P' || up === 'P1/2') return 'bg-green-500 text-white font-bold';
  if (up.startsWith('NB') || up === 'BT' || up === 'NBT') return 'bg-amber-200 text-amber-950 font-semibold';
  if (up === 'OL' || up === '1/2OL' || up === 'NKL' || up === '1/2NKL' || up === 'BH' || up === 'NBH' || up === 'TS' || up === 'NTS' || up === 'NỐ' || up === 'NO' || up === 'NCỐ') {
    return 'bg-rose-200 text-rose-950 font-semibold';
  }
  if (up === 'NCD' || up === '1/2NCD' || up === 'CĐ' || up === 'CD') {
    return 'bg-purple-200 text-purple-950 font-bold';
  }
  if (up === '1/2A') return 'bg-orange-100 text-orange-950 font-semibold';
  if (up === 'G5-9') return 'bg-lime-100 text-lime-950 font-medium';
  if (up === 'G5') return 'bg-yellow-50 text-amber-950 font-medium';
  return 'bg-white text-slate-900 font-medium';
}

export function isScheduleWorkingCode(code: string): boolean {
  const up = code.trim().toUpperCase().replace(/\s+/g, '');
  if (!up) return false;
  if (
    up === 'NT' ||
    up === 'NP' ||
    up === 'L' ||
    up === 'NL' ||
    up === 'BL' ||
    up === 'NBL' ||
    up === 'BT' ||
    up === 'NBT' ||
    up === 'OL' ||
    up === 'NKL' ||
    up === 'BH' ||
    up === 'NBH' ||
    up === 'TS' ||
    up === 'NTS' ||
    up === 'NỐ' ||
    up === 'NO' ||
    up === 'NCỐ' ||
    up === 'NCD' ||
    up === 'CĐ' ||
    up === 'CD' ||
    up === 'NB' ||
    up.startsWith('NB-')
  ) {
    return false;
  }
  return true;
}

export function isOffShiftCode(code: string): boolean {
  const up = code.trim().toUpperCase().replace(/\s+/g, '');
  if (!up) return false;
  return !isScheduleWorkingCode(up) || up.startsWith('1/2NP') || up.startsWith('1/2P') || up.startsWith('1/2L') || up.startsWith('1/2OL') || up.startsWith('1/2NT') || up.startsWith('1/2NCD');
}

export function getTimesheetCellClass(
  value: string,
  sourceCode: string | null | undefined,
  isSunday: boolean,
  isMismatchRow: boolean
): string {
  const v = value.trim().toUpperCase();
  const src = (sourceCode ?? '').trim().toUpperCase();

  if (!v) {
    if (isMismatchRow) return 'bg-red-50/70 text-red-400';
    return isSunday ? 'bg-rose-50/40 text-slate-400' : 'bg-white text-slate-400';
  }
  if (v === '+') {
    if (isMismatchRow) return 'bg-red-50/70 text-slate-900 font-semibold';
    return isSunday
      ? 'bg-rose-50/50 text-slate-900 font-semibold'
      : 'bg-white text-slate-900 font-semibold';
  }
  if (/^1\/2P/.test(v)) return 'bg-green-500 text-white font-bold';
  if (/^P(?:\s|$)/.test(v)) return 'bg-green-600 text-white font-bold';
  if (/^O(?:\s|$)/.test(v) && src === 'NT') return 'bg-emerald-600 text-white font-bold';
  if (/^O(?:\s|$)/.test(v)) return 'bg-rose-200 text-rose-950 font-semibold';
  if (/^(?:L|1\/2L|BL|1\/2BL)(?:\s|$)/.test(v)) return 'bg-sky-200 text-sky-950 font-bold';
  if (/^(?:NCD|1\/2NCD|CĐ)(?:\s|$)/.test(v)) return 'bg-purple-200 text-purple-950 font-bold';
  if (/^(?:BT|B|NBG)(?:\s|$)/.test(v)) return 'bg-amber-200 text-amber-950 font-semibold';
  if (/^-\d+(?:\.\d+)?\s+\+\d+(?:\.\d+)?/.test(v)) return 'bg-sky-100 text-sky-900 font-bold';
  if (/^\+\d/.test(v)) return 'bg-teal-100 text-teal-900 font-bold';
  if (/^-\d/.test(v)) return 'bg-amber-100 text-amber-900 font-bold';
  if (/^1\/2(?:\s|$)/.test(v)) return 'bg-slate-100 text-slate-900 font-semibold';
  return isMismatchRow ? 'bg-red-50/70 text-slate-800' : 'bg-white text-slate-800';
}
