/**
 * Normalizes a department string for case-insensitive, whitespace-trimmed comparison.
 */
export function normalizeDepartment(value: string | null | undefined): string {
  return (value ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function sameDepartment(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  const normA = normalizeDepartment(a);
  const normB = normalizeDepartment(b);
  if (!normA || !normB) return false;
  return normA === normB;
}
