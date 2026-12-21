/**
 * Password hashing (ADR 0005): argon2id via `@node-rs/argon2` (prebuilt napi binaries, also musl).
 * OWASP parameters m = 19 MiB, t = 2, p = 1 written out explicitly so a library default change
 * cannot silently weaken them. Hashes are PHC strings (`$argon2id$v=19$m=19456,t=2,p=1$…`).
 */
import { randomBytes } from 'node:crypto';
import { type Algorithm, hash, type Options, verify } from '@node-rs/argon2';

/**
 * `Algorithm` is an ambient const enum, which `isolatedModules` cannot read at runtime;
 * `Algorithm.Argon2id` is 2 in the binding.
 */
const ARGON2ID = 2 as Algorithm.Argon2id;

export const PASSWORD_HASH_OPTIONS: Readonly<Options> = Object.freeze({
  algorithm: ARGON2ID,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
});

export interface PasswordHasher {
  hash(password: string): Promise<string>;
  /** False for a wrong password and for a malformed hash (never throws for bad input). */
  verify(passwordHash: string, password: string): Promise<boolean>;
  /**
   * Verifies `password` against a hash of a random secret computed once per hasher, so a login
   * for an unknown e-mail costs the same time as a wrong password. Always false.
   */
  verifyDummy(password: string): Promise<boolean>;
}

export function hashPassword(password: string): Promise<string> {
  return hash(password, PASSWORD_HASH_OPTIONS);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

/** Argon2id hasher; the dummy hash is computed eagerly (once) when the hasher is created. */
export function createPasswordHasher(): PasswordHasher {
  const dummyHash = hashPassword(randomBytes(32).toString('base64url'));
  // Avoid an unhandled rejection before the first unknown-account login awaits it.
  dummyHash.catch(() => {});
  return {
    hash: hashPassword,
    verify: verifyPassword,
    async verifyDummy(password) {
      await verifyPassword(await dummyHash, password);
      return false;
    },
  };
}
