import fs from 'node:fs';
import path from 'node:path';

/**
 * Translates an absolute path between Windows (`D:\foo`) and WSL (`/mnt/d/foo`)
 * according to the current runtime platform so records saved on one OS remain
 * readable on the other.
 */
export function translateCrossPlatformPath(storedPath: string): string {
  const trimmed = storedPath.trim();
  if (!trimmed) return trimmed;

  const wslMatch = /^\/mnt\/([a-zA-Z])\/(.*)$/.exec(trimmed);
  if (wslMatch && process.platform === 'win32') {
    return `${wslMatch[1]!.toUpperCase()}:\\${wslMatch[2]!.replace(/\//g, '\\')}`;
  }

  const winMatch = /^([a-zA-Z]):[\\/](.*)$/.exec(trimmed);
  if (winMatch && process.platform !== 'win32') {
    return `/mnt/${winMatch[1]!.toLowerCase()}/${winMatch[2]!.replace(/\\/g, '/')}`;
  }

  return trimmed;
}

/**
 * Resolves a stored file path to an existing file on disk, checking:
 * 1. The stored path verbatim
 * 2. Cross-platform WSL <-> Windows translated path
 * 3. Any fallback directories joined with the file's basename
 */
export function resolveExistingStoragePath(
  storedPath: string | null | undefined,
  fallbackDirs: string[] = [],
): string | null {
  if (!storedPath || !storedPath.trim()) return null;

  const candidates = new Set<string>();
  const trimmed = storedPath.trim();
  candidates.add(trimmed);

  const translated = translateCrossPlatformPath(trimmed);
  if (translated !== trimmed) {
    candidates.add(translated);
  }

  const baseName = trimmed.split(/[\\/]/).pop() ?? '';
  if (baseName) {
    for (const dir of fallbackDirs) {
      if (dir) {
        candidates.add(path.resolve(dir, baseName));
      }
    }
  }

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return path.resolve(candidate);
    }
  }
  return null;
}

/**
 * Safely checks whether `targetPath` is inside `rootDir` (preventing path traversal).
 */
export function isPathInsideDir(targetPath: string, rootDir: string): boolean {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);
  const rel = path.relative(resolvedRoot, resolvedTarget);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}
