import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const CIPHER_PREFIX = 'enc:v1:';
const IV_LENGTH_BYTES = 12;
const TAG_LENGTH_BYTES = 16;

export const DEV_FALLBACK_ENCRYPTION_SECRET =
  'bot-hrmb-local-dev-encryption-key-change-in-production';

/**
 * Derives a 32-byte AES-256 key from a raw secret string.
 * Accepts either a 64-char hex key directly or any arbitrary passphrase via SHA-256.
 */
export function deriveEncryptionKey(rawKey: string): Buffer {
  const trimmed = rawKey.trim();
  if (!trimmed) {
    throw new Error('Encryption key must be non-empty');
  }
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }
  return createHash('sha256').update(trimmed, 'utf8').digest();
}

export function encryptSecret(plaintext: string, key: Buffer): string {
  if (key.length !== 32) {
    throw new Error('AES-256-GCM requires a 32-byte key');
  }
  const iv = randomBytes(IV_LENGTH_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${CIPHER_PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecret(ciphertext: string, key: Buffer): string {
  if (key.length !== 32) {
    throw new Error('AES-256-GCM requires a 32-byte key');
  }
  if (!ciphertext.startsWith(CIPHER_PREFIX)) {
    throw new Error('Unsupported encrypted secret format');
  }
  const parts = ciphertext.slice(CIPHER_PREFIX.length).split(':');
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted secret payload');
  }
  const [ivB64, tagB64, dataB64] = parts;
  if (!ivB64 || !tagB64 || dataB64 === undefined) {
    throw new Error('Malformed encrypted secret components');
  }

  const iv = Buffer.from(ivB64, 'base64');
  const tag = Buffer.from(tagB64, 'base64');
  const data = Buffer.from(dataB64, 'base64');

  if (iv.length !== IV_LENGTH_BYTES || tag.length !== TAG_LENGTH_BYTES) {
    throw new Error('Invalid encrypted secret metadata lengths');
  }

  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  return decrypted.toString('utf8');
}

export function maskSecret(plaintext: string | null | undefined): string | null {
  if (!plaintext) return null;
  const trimmed = plaintext.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 6) return '****';
  return `****${trimmed.slice(-4)}`;
}
