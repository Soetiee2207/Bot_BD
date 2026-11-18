import { hash, verify, type Options } from '@node-rs/argon2';

/**
 * Argon2id parameters (OWASP Password Storage Cheat Sheet baseline:
 * m=19 MiB, t=2, p=1). `algorithm: 2` === Algorithm.Argon2id (const enum
 * cannot be imported under isolated module transpilation).
 */
const ARGON2ID_OPTIONS: Options = {
  algorithm: 2,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
};

export const MIN_ADMIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 256;

export async function hashPassword(password: string): Promise<string> {
  const hashed = await hash(password, ARGON2ID_OPTIONS);
  if (!hashed.startsWith('$argon2id$')) {
    throw new Error('Password hash is not Argon2id');
  }
  return hashed;
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

/** Valid Argon2id hash of a random string, used to equalise timing for unknown users. */
let dummyHash: Promise<string> | null = null;
export function getDummyHash(): Promise<string> {
  dummyHash ??= hashPassword('dummy-password-for-timing-equalisation');
  return dummyHash;
}
