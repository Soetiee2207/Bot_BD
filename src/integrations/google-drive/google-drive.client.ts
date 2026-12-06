const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const GOOGLE_DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder';

export interface GoogleDriveClientOptions {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface GoogleDriveFileMeta {
  id: string;
  name: string;
  mimeType?: string;
  modifiedTime?: string;
}

export interface GoogleDriveClientPort {
  ensureFolderPath(rootFolderId: string, segments: string[]): Promise<string>;
  upsertFile(params: {
    folderId: string;
    fileName: string;
    mimeType: string;
    buffer: Buffer;
  }): Promise<GoogleDriveFileMeta>;
  deleteFileByName(folderId: string, fileName: string): Promise<boolean>;
  listFiles(folderId: string): Promise<GoogleDriveFileMeta[]>;
}

function escapeDriveQueryString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export class GoogleDriveClient implements GoogleDriveClientPort {
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly refreshToken: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private cachedToken: { token: string; expiresAtMs: number } | null = null;
  private readonly folderCache = new Map<string, string>();

  constructor(options: GoogleDriveClientOptions) {
    this.clientId = options.clientId;
    this.clientSecret = options.clientSecret;
    this.refreshToken = options.refreshToken;
    this.timeoutMs = options.timeoutMs ?? 30000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private async getAccessToken(): Promise<string> {
    if (this.cachedToken && Date.now() < this.cachedToken.expiresAtMs - 60_000) {
      return this.cachedToken.token;
    }

    const body = new URLSearchParams({
      client_id: this.clientId,
      client_secret: this.clientSecret,
      refresh_token: this.refreshToken,
      grant_type: 'refresh_token',
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(GOOGLE_OAUTH_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal: controller.signal,
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`Google Drive OAuth token refresh failed (${res.status}): ${errText.slice(0, 200)}`);
      }
      const data = (await res.json()) as { access_token?: string; expires_in?: number };
      if (!data.access_token) {
        throw new Error('Google Drive OAuth response missing access_token');
      }
      this.cachedToken = {
        token: data.access_token,
        expiresAtMs: Date.now() + (data.expires_in ?? 3600) * 1000,
      };
      return data.access_token;
    } finally {
      clearTimeout(timer);
    }
  }

  private async fetchAuthed(url: string, init: RequestInit): Promise<Response> {
    const token = await this.getAccessToken();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const headers = new Headers(init.headers);
      headers.set('Authorization', `Bearer ${token}`);
      return await this.fetchImpl(url, { ...init, headers, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  private async findChildByName(
    parentId: string,
    name: string,
    mimeType?: string,
  ): Promise<GoogleDriveFileMeta | null> {
    const clauses = [
      `'${escapeDriveQueryString(parentId)}' in parents`,
      `name = '${escapeDriveQueryString(name)}'`,
      'trashed = false',
    ];
    if (mimeType) {
      clauses.push(`mimeType = '${escapeDriveQueryString(mimeType)}'`);
    }
    const q = encodeURIComponent(clauses.join(' and '));
    const url = `${GOOGLE_DRIVE_API_BASE}/files?q=${q}&fields=files(id,name,mimeType,modifiedTime)&pageSize=5&supportsAllDrives=true&includeItemsFromAllDrives=true`;
    const res = await this.fetchAuthed(url, { method: 'GET' });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Google Drive query failed (${res.status}): ${txt.slice(0, 200)}`);
    }
    const payload = (await res.json()) as { files?: GoogleDriveFileMeta[] };
    return payload.files?.[0] ?? null;
  }

  async ensureFolderPath(rootFolderId: string, segments: string[]): Promise<string> {
    let parentId = rootFolderId;
    const cleanSegments = segments.map((s) => s.trim()).filter(Boolean);
    let cacheKey = rootFolderId;

    for (const seg of cleanSegments) {
      cacheKey = `${cacheKey}/${seg}`;
      const cached = this.folderCache.get(cacheKey);
      if (cached) {
        parentId = cached;
        continue;
      }

      const existing = await this.findChildByName(parentId, seg, FOLDER_MIME_TYPE);
      if (existing) {
        this.folderCache.set(cacheKey, existing.id);
        parentId = existing.id;
        continue;
      }

      const res = await this.fetchAuthed(
        `${GOOGLE_DRIVE_API_BASE}/files?fields=id,name&supportsAllDrives=true`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
          body: JSON.stringify({
            name: seg,
            mimeType: FOLDER_MIME_TYPE,
            parents: [parentId],
          }),
        },
      );
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        throw new Error(`Google Drive create folder "${seg}" failed (${res.status}): ${txt.slice(0, 200)}`);
      }
      const created = (await res.json()) as { id: string };
      this.folderCache.set(cacheKey, created.id);
      parentId = created.id;
    }

    return parentId;
  }

  async upsertFile(params: {
    folderId: string;
    fileName: string;
    mimeType: string;
    buffer: Buffer;
  }): Promise<GoogleDriveFileMeta> {
    const existing = await this.findChildByName(params.folderId, params.fileName);

    if (existing) {
      const url = `${GOOGLE_DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(existing.id)}?uploadType=media&fields=id,name,mimeType,modifiedTime&supportsAllDrives=true`;
      const res = await this.fetchAuthed(url, {
        method: 'PATCH',
        headers: { 'Content-Type': params.mimeType },
        body: new Uint8Array(params.buffer),
      });
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        throw new Error(`Google Drive update "${params.fileName}" failed (${res.status}): ${txt.slice(0, 200)}`);
      }
      return (await res.json()) as GoogleDriveFileMeta;
    }

    const boundary = `bot_hrmb_${Date.now().toString(36)}`;
    const metadataJson = JSON.stringify({
      name: params.fileName,
      parents: [params.folderId],
    });
    const head = Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadataJson}\r\n--${boundary}\r\nContent-Type: ${params.mimeType}\r\n\r\n`,
      'utf8',
    );
    const tail = Buffer.from(`\r\n--${boundary}--`, 'utf8');
    const multipartBody = Buffer.concat([head, params.buffer, tail]);

    const url = `${GOOGLE_DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,mimeType,modifiedTime&supportsAllDrives=true`;
    const res = await this.fetchAuthed(url, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body: new Uint8Array(multipartBody),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Google Drive upload "${params.fileName}" failed (${res.status}): ${txt.slice(0, 200)}`);
    }
    return (await res.json()) as GoogleDriveFileMeta;
  }

  async deleteFileByName(folderId: string, fileName: string): Promise<boolean> {
    const existing = await this.findChildByName(folderId, fileName);
    if (!existing) return false;
    const url = `${GOOGLE_DRIVE_API_BASE}/files/${encodeURIComponent(existing.id)}?supportsAllDrives=true`;
    const res = await this.fetchAuthed(url, { method: 'DELETE' });
    if (!res.ok && res.status !== 404) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Google Drive delete "${fileName}" failed (${res.status}): ${txt.slice(0, 200)}`);
    }
    return true;
  }

  async listFiles(folderId: string): Promise<GoogleDriveFileMeta[]> {
    const q = encodeURIComponent(`'${escapeDriveQueryString(folderId)}' in parents and trashed = false`);
    const url = `${GOOGLE_DRIVE_API_BASE}/files?q=${q}&fields=files(id,name,mimeType,modifiedTime)&pageSize=200&supportsAllDrives=true&includeItemsFromAllDrives=true`;
    const res = await this.fetchAuthed(url, { method: 'GET' });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Google Drive list failed (${res.status}): ${txt.slice(0, 200)}`);
    }
    const payload = (await res.json()) as { files?: GoogleDriveFileMeta[] };
    return payload.files ?? [];
  }
}
