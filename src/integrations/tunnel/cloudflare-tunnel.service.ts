import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { AppError } from '../../shared/errors.js';

export type PublicTunnelState = 'stopped' | 'starting' | 'running' | 'error';

export interface PublicTunnelStatus {
  status: PublicTunnelState;
  publicUrl: string | null;
  targetUrl: string;
  startedAt: string | null;
  lastError: string | null;
  cloudflaredAvailable: boolean;
}

const TRYCLOUDFLARE_URL_REGEX = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;
const STARTUP_TIMEOUT_MS = 25_000;

const WINDOWS_FALLBACK_BINARIES = [
  'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
  'C:\\Program Files\\cloudflared\\cloudflared.exe',
];

function resolveCloudflaredBinary(): string | null {
  if (process.platform === 'win32') {
    const whereResult = spawnSync('where.exe', ['cloudflared'], {
      encoding: 'utf8',
      windowsHide: true,
    });
    if (whereResult.status === 0 && whereResult.stdout) {
      const firstLine = whereResult.stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l.length > 0 && fs.existsSync(l));
      if (firstLine) return firstLine;
    }
    for (const candidate of WINDOWS_FALLBACK_BINARIES) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
    return null;
  }

  const whichResult = spawnSync('which', ['cloudflared'], { encoding: 'utf8' });
  if (whichResult.status === 0 && whichResult.stdout) {
    const firstLine = whichResult.stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0);
    if (firstLine) return firstLine;
  }
  return null;
}

export class CloudflareTunnelService {
  private readonly targetUrl: string;
  private child: ChildProcess | null = null;
  private state: PublicTunnelState = 'stopped';
  private publicUrl: string | null = null;
  private startedAt: string | null = null;
  private lastError: string | null = null;
  private startPromise: Promise<PublicTunnelStatus> | null = null;
  private intentionalStop = false;

  constructor(port: number) {
    this.targetUrl = `http://127.0.0.1:${port}`;
  }

  getStatus(): PublicTunnelStatus {
    return {
      status: this.state,
      publicUrl: this.publicUrl,
      targetUrl: this.targetUrl,
      startedAt: this.startedAt,
      lastError: this.lastError,
      cloudflaredAvailable: Boolean(resolveCloudflaredBinary()),
    };
  }

  async start(): Promise<PublicTunnelStatus> {
    if (this.state === 'running' && this.publicUrl && this.child && this.child.exitCode === null) {
      return this.getStatus();
    }
    if (this.startPromise) {
      return this.startPromise;
    }

    const binary = resolveCloudflaredBinary();
    if (!binary) {
      this.state = 'error';
      this.publicUrl = null;
      this.startedAt = null;
      this.lastError =
        'Chưa cài đặt cloudflared trên máy chủ. Vui lòng cài Cloudflare Tunnel (cloudflared) trước.';
      throw new AppError('CLOUDFLARED_NOT_FOUND', this.lastError, 503);
    }

    this.startPromise = this.spawnAndWaitForUrl(binary).finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  async stop(): Promise<PublicTunnelStatus> {
    this.intentionalStop = true;
    const proc = this.child;
    this.child = null;
    this.publicUrl = null;
    this.startedAt = null;
    this.lastError = null;
    this.state = 'stopped';

    if (proc && proc.exitCode === null) {
      await new Promise<void>((resolve) => {
        const forceTimer = setTimeout(() => {
          try {
            proc.kill('SIGKILL');
          } catch {
            // ignore
          }
          resolve();
        }, 3_000);

        proc.once('exit', () => {
          clearTimeout(forceTimer);
          resolve();
        });

        try {
          proc.kill('SIGTERM');
        } catch {
          clearTimeout(forceTimer);
          resolve();
        }
      });
    }

    return this.getStatus();
  }

  private spawnAndWaitForUrl(binary: string): Promise<PublicTunnelStatus> {
    return new Promise<PublicTunnelStatus>((resolve, reject) => {
      this.intentionalStop = false;
      this.state = 'starting';
      this.publicUrl = null;
      this.startedAt = null;
      this.lastError = null;

      let settled = false;
      let outputTail = '';

      const proc = spawn(binary, ['tunnel', '--no-autoupdate', '--url', this.targetUrl], {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      this.child = proc;

      const finishWithError = (code: string, message: string, statusCode = 502) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutId);
        this.state = 'error';
        this.publicUrl = null;
        this.startedAt = null;
        this.lastError = message;
        if (this.child === proc) {
          this.child = null;
        }
        try {
          if (proc.exitCode === null) proc.kill('SIGTERM');
        } catch {
          // ignore
        }
        reject(new AppError(code, message, statusCode));
      };

      const timeoutId = setTimeout(() => {
        finishWithError(
          'TUNNEL_START_TIMEOUT',
          'Quá thời gian chờ tạo Public Link Cloudflare. Vui lòng kiểm tra kết nối mạng và thử lại.',
          504,
        );
      }, STARTUP_TIMEOUT_MS);

      const handleChunk = (chunk: Buffer) => {
        const text = chunk.toString('utf8');
        outputTail = (outputTail + text).slice(-2000);
        if (settled) return;

        const match = TRYCLOUDFLARE_URL_REGEX.exec(text) ?? TRYCLOUDFLARE_URL_REGEX.exec(outputTail);
        if (match) {
          settled = true;
          clearTimeout(timeoutId);
          this.state = 'running';
          this.publicUrl = match[0];
          this.startedAt = new Date().toISOString();
          this.lastError = null;
          resolve(this.getStatus());
        }
      };

      proc.stdout?.on('data', handleChunk);
      proc.stderr?.on('data', handleChunk);

      proc.once('error', (err) => {
        finishWithError(
          'TUNNEL_SPAWN_FAILED',
          `Không thể khởi chạy cloudflared: ${err.message}`,
          500,
        );
      });

      proc.once('exit', (code, signal) => {
        if (this.child === proc) {
          this.child = null;
        }

        if (!settled) {
          const reason = signal ? `signal ${signal}` : `mã thoát ${code ?? 'unknown'}`;
          finishWithError(
            'TUNNEL_EXITED_EARLY',
            `Cloudflare Tunnel dừng đột ngột khi khởi tạo (${reason}).`,
            502,
          );
          return;
        }

        if (!this.intentionalStop) {
          this.state = 'stopped';
          this.publicUrl = null;
          this.startedAt = null;
          this.lastError = `Cloudflare Tunnel đã ngừng hoạt động (mã thoát ${code ?? 'unknown'}).`;
        }
      });
    });
  }
}
