import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isPathInsideDir, resolveExistingStoragePath } from '../../shared/storage-paths.js';

export const SUPABASE_STORAGE_PREFIX = 'supabase://';
export const XLSX_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export interface FileStorageAdapter {
  readonly kind: 'local' | 'supabase';
  /** Stores a buffer under `key` (e.g. `schedules/BD/abc.xlsx`) and returns a canonical ref to persist in DB. */
  put(key: string, buffer: Buffer, contentType?: string): Promise<string>;
  /** Retrieves the file contents by key or canonical ref. Returns `null` if not found. */
  get(keyOrRef: string): Promise<Buffer | null>;
  /** Checks whether a file exists for the given key or canonical ref. */
  exists(keyOrRef: string): Promise<boolean>;
  /** Deletes a file by key or canonical ref. Returns `true` if deleted. */
  delete(keyOrRef: string): Promise<boolean>;
  /**
   * Resolves a readable local disk path for ExcelJS builders that expect a file path.
   * Remote adapters (Supabase) download once and cache under `os.tmpdir()`.
   */
  resolveLocalCachePath(keyOrRef: string, allowedLocalRoots?: string[]): Promise<string | null>;
}

export function isSupabaseStorageRef(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.startsWith(SUPABASE_STORAGE_PREFIX);
}

function normalizeObjectKey(key: string): string {
  const clean = key.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean || clean.includes('..')) {
    throw new Error(`Invalid storage object key: "${key}"`);
  }
  return clean;
}

function encodeObjectPath(key: string): string {
  return normalizeObjectKey(key)
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function parseSupabaseRef(ref: string): { bucket: string; key: string } | null {
  if (!ref.startsWith(SUPABASE_STORAGE_PREFIX)) return null;
  const rest = ref.slice(SUPABASE_STORAGE_PREFIX.length);
  const slashIdx = rest.indexOf('/');
  if (slashIdx <= 0 || slashIdx === rest.length - 1) return null;
  return {
    bucket: rest.slice(0, slashIdx),
    key: normalizeObjectKey(rest.slice(slashIdx + 1)),
  };
}

export class LocalDiskStorageAdapter implements FileStorageAdapter {
  readonly kind = 'local' as const;
  private readonly resolvedRoot: string;

  constructor(rootDir: string) {
    this.resolvedRoot = path.resolve(rootDir);
  }

  private keyToPath(key: string): string {
    const clean = normalizeObjectKey(key);
    const full = path.resolve(this.resolvedRoot, clean);
    if (!isPathInsideDir(full, this.resolvedRoot)) {
      throw new Error(`Storage key escapes root directory: "${key}"`);
    }
    return full;
  }

  async put(key: string, buffer: Buffer, _contentType?: string): Promise<string> {
    const fullPath = this.keyToPath(key);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    const tmpPath = `${fullPath}.tmp-${Date.now()}`;
    fs.writeFileSync(tmpPath, buffer);
    fs.renameSync(tmpPath, fullPath);
    return fullPath;
  }

  async get(keyOrRef: string): Promise<Buffer | null> {
    const localPath = await this.resolveLocalCachePath(keyOrRef);
    if (!localPath) return null;
    return fs.readFileSync(localPath);
  }

  async exists(keyOrRef: string): Promise<boolean> {
    const localPath = await this.resolveLocalCachePath(keyOrRef);
    return localPath !== null;
  }

  async delete(keyOrRef: string): Promise<boolean> {
    const localPath = await this.resolveLocalCachePath(keyOrRef);
    if (!localPath || !fs.existsSync(localPath)) return false;
    fs.rmSync(localPath, { force: true });
    return true;
  }

  async resolveLocalCachePath(
    keyOrRef: string,
    allowedLocalRoots: string[] = [],
  ): Promise<string | null> {
    if (!keyOrRef) return null;
    if (path.isAbsolute(keyOrRef)) {
      return resolveExistingStoragePath(keyOrRef, [this.resolvedRoot, ...allowedLocalRoots]);
    }
    const resolved = resolveExistingStoragePath(keyOrRef, [this.resolvedRoot, ...allowedLocalRoots]);
    if (resolved) return resolved;
    const candidate = path.resolve(this.resolvedRoot, keyOrRef);
    if (isPathInsideDir(candidate, this.resolvedRoot) && fs.existsSync(candidate)) {
      return candidate;
    }
    return null;
  }
}

export interface SupabaseStorageAdapterOptions {
  supabaseUrl: string;
  serviceRoleKey: string;
  bucket: string;
  cacheDir?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class SupabaseStorageAdapter implements FileStorageAdapter {
  readonly kind = 'supabase' as const;
  private readonly baseUrl: string;
  private readonly serviceRoleKey: string;
  private readonly bucket: string;
  private readonly cacheDir: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: SupabaseStorageAdapterOptions) {
    this.baseUrl = options.supabaseUrl.replace(/\/+$/, '');
    this.serviceRoleKey = options.serviceRoleKey.trim();
    this.bucket = options.bucket.trim();
    this.cacheDir = path.resolve(
      options.cacheDir ?? path.join(os.tmpdir(), 'bot-baoduong-template-cache'),
    );
    this.timeoutMs = options.timeoutMs ?? 20000;
    this.fetchImpl = options.fetchImpl ?? fetch;

    if (!this.baseUrl || !this.serviceRoleKey || !this.bucket) {
      throw new Error('SupabaseStorageAdapter requires supabaseUrl, serviceRoleKey, and bucket');
    }
  }

  private authHeaders(extra?: Record<string, string>): Record<string, string> {
    return {
      Authorization: `Bearer ${this.serviceRoleKey}`,
      apikey: this.serviceRoleKey,
      ...extra,
    };
  }

  private targetFromRef(keyOrRef: string): { bucket: string; key: string } {
    const parsed = parseSupabaseRef(keyOrRef);
    if (parsed) return parsed;
    return { bucket: this.bucket, key: normalizeObjectKey(keyOrRef) };
  }

  private cacheFilePath(bucket: string, key: string): string {
    const hash = crypto.createHash('sha256').update(`${bucket}/${key}`).digest('hex').slice(0, 24);
    const ext = path.extname(key) || '.xlsx';
    return path.join(this.cacheDir, `${hash}${ext}`);
  }

  private async fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      return await this.fetchImpl(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  async put(
    key: string,
    buffer: Buffer,
    contentType: string = XLSX_CONTENT_TYPE,
  ): Promise<string> {
    const cleanKey = normalizeObjectKey(key);
    const url = `${this.baseUrl}/storage/v1/object/${encodeURIComponent(this.bucket)}/${encodeObjectPath(cleanKey)}`;
    const res = await this.fetchWithTimeout(url, {
      method: 'POST',
      headers: this.authHeaders({
        'Content-Type': contentType,
        'x-upsert': 'true',
      }),
      body: new Uint8Array(buffer),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(
        `Supabase Storage upload failed (${res.status}) for "${cleanKey}": ${errText.slice(0, 200)}`,
      );
    }

    // Populate local cache immediately so subsequent exports don't need a round-trip
    fs.mkdirSync(this.cacheDir, { recursive: true });
    fs.writeFileSync(this.cacheFilePath(this.bucket, cleanKey), buffer);

    return `${SUPABASE_STORAGE_PREFIX}${this.bucket}/${cleanKey}`;
  }

  async get(keyOrRef: string): Promise<Buffer | null> {
    const { bucket, key } = this.targetFromRef(keyOrRef);
    const url = `${this.baseUrl}/storage/v1/object/${encodeURIComponent(bucket)}/${encodeObjectPath(key)}`;
    const res = await this.fetchWithTimeout(url, {
      method: 'GET',
      headers: this.authHeaders(),
    });
    if (res.status === 404 || res.status === 400) {
      return null;
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(
        `Supabase Storage download failed (${res.status}) for "${bucket}/${key}": ${errText.slice(0, 200)}`,
      );
    }
    const arrayBuf = await res.arrayBuffer();
    return Buffer.from(arrayBuf);
  }

  async exists(keyOrRef: string): Promise<boolean> {
    const buf = await this.get(keyOrRef);
    return buf !== null;
  }

  async delete(keyOrRef: string): Promise<boolean> {
    const { bucket, key } = this.targetFromRef(keyOrRef);
    const cached = this.cacheFilePath(bucket, key);
    if (fs.existsSync(cached)) {
      fs.rmSync(cached, { force: true });
    }
    const url = `${this.baseUrl}/storage/v1/object/${encodeURIComponent(bucket)}`;
    const res = await this.fetchWithTimeout(url, {
      method: 'DELETE',
      headers: this.authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ prefixes: [key] }),
    });
    if (!res.ok && res.status !== 404) {
      const errText = await res.text().catch(() => '');
      throw new Error(
        `Supabase Storage delete failed (${res.status}) for "${bucket}/${key}": ${errText.slice(0, 200)}`,
      );
    }
    return res.ok;
  }

  async resolveLocalCachePath(
    keyOrRef: string,
    allowedLocalRoots: string[] = [],
  ): Promise<string | null> {
    if (!keyOrRef) return null;
    // Allow seamless reading of legacy local paths during migration cutover
    if (!isSupabaseStorageRef(keyOrRef) && allowedLocalRoots.length > 0) {
      const legacyLocal = resolveExistingStoragePath(keyOrRef, allowedLocalRoots);
      if (legacyLocal) return legacyLocal;
    }

    const { bucket, key } = this.targetFromRef(keyOrRef);
    const cached = this.cacheFilePath(bucket, key);
    if (fs.existsSync(cached)) return cached;

    const buf = await this.get(keyOrRef);
    if (!buf) return null;
    fs.mkdirSync(this.cacheDir, { recursive: true });
    const tmp = `${cached}.tmp-${Date.now()}`;
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, cached);
    return cached;
  }
}

export function createTemplateStorageAdapter(opts: {
  provider: 'local' | 'supabase';
  localRootDir: string;
  supabaseUrl?: string | null;
  supabaseServiceRoleKey?: string | null;
  supabaseBucket?: string | null;
}): FileStorageAdapter {
  if (
    opts.provider === 'supabase' &&
    opts.supabaseUrl?.trim() &&
    opts.supabaseServiceRoleKey?.trim()
  ) {
    return new SupabaseStorageAdapter({
      supabaseUrl: opts.supabaseUrl,
      serviceRoleKey: opts.supabaseServiceRoleKey,
      bucket: opts.supabaseBucket?.trim() || 'bot-baoduong-templates',
    });
  }
  return new LocalDiskStorageAdapter(opts.localRootDir);
}
