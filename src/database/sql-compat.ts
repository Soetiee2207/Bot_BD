/**
 * Converts SQLite-style SQL queries (`?` positional or `@named` parameters,
 * optional `COLLATE NOCASE`) into PostgreSQL `$1, $2, ...` parameterized SQL.
 * Ignores `?` and `@` inside single-quoted string literals.
 */
export function compileSqlForPg(
  sql: string,
  params?: unknown[] | Record<string, unknown>,
): { text: string; values: unknown[] } {
  // Strip SQLite-only COLLATE NOCASE (PostgreSQL schema uses CITEXT columns instead)
  const normalizedSql = sql.replace(/\s+COLLATE\s+NOCASE\b/gi, '');

  if (params === undefined) {
    return { text: normalizedSql, values: [] };
  }

  const values: unknown[] = [];
  let text = '';
  let inSingleQuote = false;
  let positionalIdx = 0;
  const namedIndexMap = new Map<string, number>();

  for (let i = 0; i < normalizedSql.length; i++) {
    const ch = normalizedSql[i]!;

    if (ch === "'") {
      text += ch;
      if (inSingleQuote && normalizedSql[i + 1] === "'") {
        // Escaped single quote ''
        text += normalizedSql[i + 1]!;
        i++;
      } else {
        inSingleQuote = !inSingleQuote;
      }
      continue;
    }

    if (!inSingleQuote) {
      if (ch === '?' && Array.isArray(params)) {
        values.push(params[positionalIdx++] ?? null);
        text += `$${values.length}`;
        continue;
      }
      if (ch === '@' && !Array.isArray(params)) {
        const match = /^@([A-Za-z_][A-Za-z0-9_]*)/.exec(normalizedSql.slice(i));
        if (match) {
          const key = match[1]!;
          let pgIdx = namedIndexMap.get(key);
          if (pgIdx === undefined) {
            values.push(params[key] ?? null);
            pgIdx = values.length;
            namedIndexMap.set(key, pgIdx);
          }
          text += `$${pgIdx}`;
          i += key.length;
          continue;
        }
      }
    }

    text += ch;
  }

  return { text, values };
}
