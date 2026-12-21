import { parseOptions } from '@node-rs/argon2';
import { describe, expect, it } from 'vitest';
import {
  createPasswordHasher,
  hashPassword,
  PASSWORD_HASH_OPTIONS,
  verifyPassword,
} from '../src/auth/password';
import { generateRefreshToken, hashRefreshToken } from '../src/auth/refresh';
import { testPassword } from './support-http';

describe('password hashing (argon2id)', () => {
  it('hashes with argon2id m=19456 t=2 p=1 and verifies', async () => {
    const password = testPassword();
    const hash = await hashPassword(password);
    expect(hash.startsWith('$argon2id$v=19$m=19456,t=2,p=1$')).toBe(true);
    expect(parseOptions(hash)).toMatchObject({ memoryCost: 19456, timeCost: 2, parallelism: 1 });
    expect(PASSWORD_HASH_OPTIONS).toMatchObject({ memoryCost: 19456, timeCost: 2, parallelism: 1 });
    expect(await verifyPassword(hash, password)).toBe(true);
    expect(await verifyPassword(hash, `${password}x`)).toBe(false);
  });

  it('salts every hash', async () => {
    const password = testPassword();
    expect(await hashPassword(password)).not.toBe(await hashPassword(password));
  });

  it('does not trim or normalise passwords', async () => {
    const password = `${testPassword()} `;
    const hash = await hashPassword(password);
    expect(await verifyPassword(hash, password.trim())).toBe(false);
    const composed = 'Šárka-heslo-123';
    const decomposed = composed.normalize('NFD');
    expect(await verifyPassword(await hashPassword(composed), decomposed)).toBe(false);
  });

  it('treats a malformed hash as a mismatch instead of throwing', async () => {
    expect(await verifyPassword('not-a-hash', testPassword())).toBe(false);
  });

  it('verifyDummy always fails but still runs a verification', async () => {
    const hasher = createPasswordHasher();
    expect(await hasher.verifyDummy(testPassword())).toBe(false);
    const password = testPassword();
    expect(await hasher.verify(await hasher.hash(password), password)).toBe(true);
  });
});

describe('refresh tokens', () => {
  it('are 32 random bytes in base64url and hash to sha256 hex', () => {
    const token = generateRefreshToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(generateRefreshToken()).not.toBe(token);
    expect(hashRefreshToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashRefreshToken(token)).toBe(hashRefreshToken(token));
  });
});
