import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createTemplateStorageAdapter,
  isSupabaseStorageRef,
  LocalDiskStorageAdapter,
  SupabaseStorageAdapter,
  XLSX_CONTENT_TYPE,
} from '../src/integrations/storage/file-storage.adapter.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('FileStorageAdapter (Option 1: Supabase Storage for templates + local fallback)', () => {
  it('stores, reads, caches, and deletes files via LocalDiskStorageAdapter', async () => {
    const root = makeTempDir('fs-local-');
    const adapter = new LocalDiskStorageAdapter(root);
    const sample = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x01, 0x02]);

    const ref = await adapter.put('schedules/templates/BD/tpl-1.xlsx', sample, XLSX_CONTENT_TYPE);
    expect(isSupabaseStorageRef(ref)).toBe(false);
    expect(await adapter.exists(ref)).toBe(true);
    expect(await adapter.get(ref)).toEqual(sample);

    const resolved = await adapter.resolveLocalCachePath(ref);
    expect(resolved).toBe(ref);

    expect(await adapter.delete(ref)).toBe(true);
    expect(await adapter.exists(ref)).toBe(false);
    expect(await adapter.get(ref)).toBeNull();
  });

  it('uploads, caches locally, downloads on cold cache, and deletes via SupabaseStorageAdapter', async () => {
    const cacheDir = makeTempDir('fs-supa-cache-');
    const remoteStore = new Map<string, Buffer>();
    const calls: string[] = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${url}`);

      if (method === 'POST') {
        const body = init?.body as Uint8Array;
        const key = decodeURIComponent(url.split('/object/my-bucket/')[1] ?? '');
        remoteStore.set(key, Buffer.from(body));
        return new Response(JSON.stringify({ Key: `my-bucket/${key}` }), { status: 200 });
      }
      if (method === 'GET') {
        const key = decodeURIComponent(url.split('/object/my-bucket/')[1] ?? '');
        const found = remoteStore.get(key);
        if (!found) return new Response('Not found', { status: 404 });
        return new Response(new Uint8Array(found), { status: 200 });
      }
      if (method === 'DELETE') {
        const payload = JSON.parse(String(init?.body ?? '{}')) as { prefixes?: string[] };
        for (const p of payload.prefixes ?? []) {
          remoteStore.delete(p);
        }
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response('Method not allowed', { status: 405 });
    };

    const adapter = new SupabaseStorageAdapter({
      supabaseUrl: 'https://demo.supabase.co',
      serviceRoleKey: 'srv-secret-key',
      bucket: 'my-bucket',
      cacheDir,
      fetchImpl: mockFetch,
    });

    const sample = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x09, 0x08]);
    const ref = await adapter.put('timesheets/templates/BD/tpl-9.xlsx', sample, XLSX_CONTENT_TYPE);
    expect(ref).toBe('supabase://my-bucket/timesheets/templates/BD/tpl-9.xlsx');
    expect(isSupabaseStorageRef(ref)).toBe(true);
    expect(remoteStore.has('timesheets/templates/BD/tpl-9.xlsx')).toBe(true);

    // Warm cache: resolveLocalCachePath should NOT trigger an extra GET request
    const callsBeforeWarm = calls.length;
    const warmPath = await adapter.resolveLocalCachePath(ref);
    expect(warmPath).not.toBeNull();
    expect(fs.readFileSync(warmPath!)).toEqual(sample);
    expect(calls.length).toBe(callsBeforeWarm);

    // Simulate container restart by wiping local cache -> refetches from Supabase transparently
    fs.rmSync(warmPath!, { force: true });
    const coldPath = await adapter.resolveLocalCachePath(ref);
    expect(coldPath).not.toBeNull();
    expect(fs.readFileSync(coldPath!)).toEqual(sample);
    expect(calls.some((c) => c.startsWith('GET '))).toBe(true);

    // Delete removes both remote object and local cache
    expect(await adapter.delete(ref)).toBe(true);
    expect(remoteStore.has('timesheets/templates/BD/tpl-9.xlsx')).toBe(false);
    expect(fs.existsSync(coldPath!)).toBe(false);
    expect(await adapter.get(ref)).toBeNull();
  });

  it('selects adapter properly in createTemplateStorageAdapter factory', () => {
    const localRoot = makeTempDir('fs-factory-');
    const local = createTemplateStorageAdapter({
      provider: 'local',
      localRootDir: localRoot,
    });
    expect(local.kind).toBe('local');

    // Falls back to local when supabase credentials are missing
    const fallback = createTemplateStorageAdapter({
      provider: 'supabase',
      localRootDir: localRoot,
      supabaseUrl: null,
      supabaseServiceRoleKey: null,
    });
    expect(fallback.kind).toBe('local');

    const supa = createTemplateStorageAdapter({
      provider: 'supabase',
      localRootDir: localRoot,
      supabaseUrl: 'https://demo.supabase.co',
      supabaseServiceRoleKey: 'srv-key',
      supabaseBucket: 'templates',
    });
    expect(supa.kind).toBe('supabase');
  });
});
