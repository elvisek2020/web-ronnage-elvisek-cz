import { randomUUID } from 'node:crypto';
import { decodeJwt, decodeProtectedHeader, SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import {
  ACCESS_TOKEN_AUDIENCE,
  ACCESS_TOKEN_ISSUER,
  createAccessTokenService,
} from '../src/auth/tokens';
import { manualClock, TEST_JWT_SECRET } from './support-http';

const key = new TextEncoder().encode(TEST_JWT_SECRET);

function service(clock = manualClock(), secret = TEST_JWT_SECRET) {
  return { clock, tokens: createAccessTokenService({ secret, ttlS: 900, now: clock.now }) };
}

describe('access tokens', () => {
  it('issues an HS256 JWT with sub/iss/aud/iat/exp and verifies it', async () => {
    const { clock, tokens } = service();
    const accountId = randomUUID();
    const { token, expiresInS } = await tokens.issue(accountId, 3);
    expect(expiresInS).toBe(900);
    expect(decodeProtectedHeader(token)).toEqual({ alg: 'HS256', typ: 'JWT' });
    const nowS = Math.floor(clock.now() / 1000);
    expect(decodeJwt(token)).toEqual({
      sub: accountId,
      epoch: 3,
      iss: ACCESS_TOKEN_ISSUER,
      aud: ACCESS_TOKEN_AUDIENCE,
      iat: nowS,
      exp: nowS + 900,
    });
    expect(await tokens.verify(token)).toEqual({
      accountId,
      expiresAtMs: (nowS + 900) * 1000,
      credentialsEpoch: 3,
    });
  });

  it('expires after ttl (with 5 s tolerance) using the injected clock', async () => {
    const { clock, tokens } = service();
    const { token } = await tokens.issue(randomUUID(), 0);
    clock.advance(900_000 + 4_000);
    expect(await tokens.verify(token)).not.toBeNull();
    clock.advance(2_000);
    expect(await tokens.verify(token)).toBeNull();
  });

  it('rejects a token signed with another secret', async () => {
    const other = service(manualClock(), 'another-secret-that-is-long-enough-0123456789');
    const { token } = await other.tokens.issue(randomUUID(), 0);
    expect(await service().tokens.verify(token)).toBeNull();
  });

  it.each([
    ['wrong audience', { aud: 'someone-else', iss: ACCESS_TOKEN_ISSUER }],
    ['wrong issuer', { aud: ACCESS_TOKEN_AUDIENCE, iss: 'someone-else' }],
  ])('rejects a token with a %s', async (_label, claims) => {
    const { clock, tokens } = service();
    const nowS = Math.floor(clock.now() / 1000);
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(randomUUID())
      .setIssuer(claims.iss)
      .setAudience(claims.aud)
      .setIssuedAt(nowS)
      .setExpirationTime(nowS + 60)
      .sign(key);
    expect(await tokens.verify(token)).toBeNull();
  });

  it('rejects another algorithm (HS512) and alg none', async () => {
    const { clock, tokens } = service();
    const nowS = Math.floor(clock.now() / 1000);
    const hs512 = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS512' })
      .setSubject(randomUUID())
      .setIssuer(ACCESS_TOKEN_ISSUER)
      .setAudience(ACCESS_TOKEN_AUDIENCE)
      .setExpirationTime(nowS + 60)
      .sign(new TextEncoder().encode(TEST_JWT_SECRET.repeat(2)));
    expect(await tokens.verify(hs512)).toBeNull();

    const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const none = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({
      sub: randomUUID(),
      iss: ACCESS_TOKEN_ISSUER,
      aud: ACCESS_TOKEN_AUDIENCE,
      exp: nowS + 60,
    })}.`;
    expect(await tokens.verify(none)).toBeNull();
  });

  it('rejects a token without sub and garbage input', async () => {
    const { clock, tokens } = service();
    const nowS = Math.floor(clock.now() / 1000);
    const noSub = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(ACCESS_TOKEN_ISSUER)
      .setAudience(ACCESS_TOKEN_AUDIENCE)
      .setExpirationTime(nowS + 60)
      .sign(key);
    expect(await tokens.verify(noSub)).toBeNull();
    expect(await tokens.verify('')).toBeNull();
    expect(await tokens.verify('garbage')).toBeNull();
    expect(await tokens.verify('a.b.c')).toBeNull();
    expect(await tokens.verify('x'.repeat(10_000))).toBeNull();
  });

  it('refuses an empty secret', () => {
    expect(() => createAccessTokenService({ secret: '', ttlS: 900 })).toThrow();
  });
});
