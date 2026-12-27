/**
 * M4.1 zone join gate (docs/milestones/M4.1.md §5.3): `authenticateZoneJoin` asks the e-mail
 * verification gate right after the access token and before the character lookup.
 */
import { randomUUID } from 'node:crypto';
import { ServerError } from '@colyseus/core';
import { ERROR_CODES, PROTOCOL_VERSION, type ProtocolError } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { createEmailVerificationGate } from '../src/auth/email-verification';
import type { EmailVerificationGate, EmailVerificationStatus } from '../src/auth/types';
import type { CharacterRecord } from '../src/characters/types';
import { authenticateZoneJoin } from '../src/rooms/ZoneRoom';
import { TEST_ZONE, testDeps } from './fixtures';
import { counterValue } from './support-http';

const ACCOUNT_ID = randomUUID();
const TOKEN = 'valid-test-token';

function character(): CharacterRecord {
  return {
    id: randomUUID(),
    accountId: ACCOUNT_ID,
    name: 'Brodec',
    classId: 'class.warden',
    level: 1,
    xp: 0,
    sp: 0,
    zoneId: TEST_ZONE.id,
    x: 50,
    z: 50,
    heading: 0,
    hp: 100,
    mp: 50,
    karma: 0,
    pkCount: 0,
    answer: null,
    answerRank: 0,
    appearance: {},
    version: 1,
    createdAt: new Date(0),
    lastPlayedAt: null,
  };
}

function setup(gate: EmailVerificationGate) {
  const record = character();
  let characterLookups = 0;
  const deps = testDeps({
    tokens: {
      verify: (token) =>
        Promise.resolve(
          token === TOKEN ? { accountId: ACCOUNT_ID, expiresAtMs: Date.now() + 60_000 } : null,
        ),
    },
    characters: {
      listByAccount: () => Promise.resolve([]),
      findOwned: (accountId, characterId) => {
        characterLookups += 1;
        return Promise.resolve(
          accountId === record.accountId && characterId === record.id ? record : null,
        );
      },
      create: () => Promise.reject(new Error('not used')),
      saveState: () => Promise.resolve({ ok: false, reason: 'not_found' }),
      firstCharacterIdOfAccount: () => Promise.resolve(null),
      softDelete: () => Promise.resolve({ ok: false, reason: 'not_found' }),
      chooseName: () => Promise.resolve({ ok: false, reason: 'not_found' }),
    },
    emailGate: gate,
  });
  const join = (accessToken = TOKEN) =>
    authenticateZoneJoin(deps, {
      protocolVersion: PROTOCOL_VERSION,
      accessToken,
      characterId: record.id,
    });
  return { deps, record, join, lookups: () => characterLookups };
}

const gateAnswering = (status: EmailVerificationStatus): EmailVerificationGate => ({
  status: (accountId) =>
    accountId === ACCOUNT_ID ? Promise.resolve(status) : Promise.resolve('unknown_account'),
});

async function rejection(promise: Promise<unknown>): Promise<ServerError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ServerError) return error;
    throw error;
  }
  throw new Error('join was not rejected');
}

function expectCode(error: ServerError, expected: ProtocolError) {
  expect(error.code).toBe(expected.code);
  expect(error.message).toBe(expected.i18nKey);
}

describe('zone join e-mail gate', () => {
  it('rejects an unverified account with 4007 before loading the character', async () => {
    const { deps, join, lookups } = setup(gateAnswering('unverified'));
    expectCode(await rejection(join()), ERROR_CODES.email_not_verified);
    expect(ERROR_CODES.email_not_verified.code).toBe(4007);
    expect(lookups()).toBe(0);
    expect(await counterValue(deps.metrics, 'zoneJoins', { result: 'email_not_verified' })).toBe(1);
  });

  it('rejects an unknown account with 4004', async () => {
    const { deps, join } = setup(gateAnswering('unknown_account'));
    expectCode(await rejection(join()), ERROR_CODES.unauthorized);
    expect(await counterValue(deps.metrics, 'zoneJoins', { result: 'unauthorized' })).toBe(1);
  });

  it('rejects with 4500 when the gate fails', async () => {
    const { deps, join, lookups } = setup({
      status: () => Promise.reject(new Error('db down')),
    });
    expectCode(await rejection(join()), ERROR_CODES.server_error);
    expect(lookups()).toBe(0);
    expect(await counterValue(deps.metrics, 'zoneJoins', { result: 'error' })).toBe(1);
  });

  it('checks the token first (an invalid token never reaches the gate)', async () => {
    let asked = 0;
    const { join } = setup({
      status: () => {
        asked += 1;
        return Promise.resolve('verified');
      },
    });
    expectCode(await rejection(join('wrong-token')), ERROR_CODES.unauthorized);
    expect(asked).toBe(0);
  });

  it('lets a verified account join', async () => {
    const { record, join, lookups } = setup(gateAnswering('verified'));
    await expect(join()).resolves.toMatchObject({ accountId: ACCOUNT_ID, character: record });
    expect(lookups()).toBe(1);
  });

  it('lets every account join with verification off (gate built with required=false)', async () => {
    const { record, join } = setup(
      createEmailVerificationGate(
        { findById: () => Promise.reject(new Error('must not query with verification off')) },
        false,
      ),
    );
    await expect(join()).resolves.toMatchObject({ character: record });
  });

  it('asks the gate on every join with verification on (the gate is required, never fails open)', async () => {
    const unverified = setup(
      createEmailVerificationGate(
        {
          findById: (id) =>
            Promise.resolve(id === ACCOUNT_ID ? ({ id, emailVerifiedAt: null } as never) : null),
        },
        true,
      ),
    );
    expectCode(await rejection(unverified.join()), ERROR_CODES.email_not_verified);
  });
});
