/**
 * Security review 2026-12-27, ucty-2 / spojeni-3: a password reset over HTTP and the running room, wired together as in index.ts (one
 * moderation repository, tokens that ask the account). The parts have tests of their own: zone-room-password-reset, current-credentials.
 */
import { readFileSync } from 'node:fs';
import { API_ROUTES, ERROR_CODES, PROTOCOL_VERSION, ZONE_ROOM_NAME } from '@ronnage/protocol';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { withCurrentCredentials } from '../src/auth/current-credentials';
import { createMemoryModerationRepository } from '../src/persistence/memory-moderation';
import { TEST_ZONE, testDeps } from './fixtures';
import {
  type ApiHarness,
  createApiHarness,
  fakePasswordHasher,
  httpTestContent,
  testPassword,
} from './support-http';
import { type CombinedServer, createPlayer, startCombinedServer } from './support-leave';
import { MessageLog } from './support-room';

let harness: ApiHarness;
let server: CombinedServer;

beforeAll(async () => {
  harness = createApiHarness({ passwords: fakePasswordHasher() });
  const content = httpTestContent();
  const moderation = createMemoryModerationRepository();
  server = await startCombinedServer(
    testDeps({
      api: { ...harness.deps, content, moderation },
      zoneId: TEST_ZONE.id,
      content,
      tokens: withCurrentCredentials(harness.deps.tokens, harness.accounts),
      characters: harness.characters,
      metrics: harness.metrics,
      moderation,
    }),
  );
});
afterAll(async () => {
  await server.colyseus.shutdown();
});

async function join(accessToken: string, characterId: string): Promise<MessageLog> {
  const room = await server.colyseus.sdk.joinOrCreate(ZONE_ROOM_NAME, {
    ...{ protocolVersion: PROTOCOL_VERSION, accessToken, characterId },
  });
  room.reconnection.enabled = false;
  return new MessageLog(room);
}

it('ends the game that runs, the old token enters no more, the new password does', async () => {
  const { accountId, bearer, characterId } = await createPlayer(server, 'Bořivoj');
  const intruder = await join(bearer, characterId);
  await intruder.next('self');

  const email = (await harness.accounts.findById(accountId))?.email ?? '';
  await server.call('POST', API_ROUTES.passwordResetRequest, { body: { email } });
  const mail = await vi.waitFor(() => {
    const sent = harness.mailer.sent.find(({ kind }) => kind === 'reset_password');
    expect(sent).toBeDefined();
    return sent!;
  });
  const token = new URL(mail.actionUrl).hash.replace('#token=', '');
  const password = testPassword();
  const reset = await server.call('POST', API_ROUTES.passwordResetConfirm, {
    body: { token, password },
  });
  expect(reset.status).toBe(204);

  expect(await intruder.next('error')).toEqual(ERROR_CODES.unauthorized);
  await expect(join(bearer, characterId)).rejects.toMatchObject({
    code: ERROR_CODES.unauthorized.code,
  });
  const login = await server.call('POST', API_ROUTES.login, { body: { email, password } });
  const { accessToken } = login.body as { accessToken: string };
  const owner = await join(accessToken, characterId);
  await owner.next('self');
  expect(owner.all('error')).toEqual([]);
});

it('index.ts hands the room tokens that ask the account, and both sides one moderation repository', () => {
  const index = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
  expect(index).toContain(
    'tokens: withCurrentCredentials(tokens, accounts, moderation.passwordChanges),',
  );
  expect(index.match(/createModerationRepository\(\s*database\.db,/g)).toHaveLength(1);
  expect(index.match(/^ +moderation,$/gm)).toHaveLength(2);
});
