/** Strips Vietnamese diacritics (including đ/Đ) for accent-insensitive comparison. */
export function stripVietnameseDiacritics(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

/** Normalizes text into an accent-insensitive, single-spaced lowercase lookup key. */
export function normalizeSearchKey(input: string): string {
  return stripVietnameseDiacritics(input).replace(/\s+/g, ' ').trim().toLowerCase();
}
