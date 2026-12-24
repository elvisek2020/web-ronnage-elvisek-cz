import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CharacterSaveBarrier } from '../src/characters/save-barrier';
import { LEAVE_SAVE_WAIT_MS } from '../src/http/character-routes';
import { TEST_ZONE, testDeps } from './fixtures';
import {
  type ApiHarness,
  createApiHarness,
  levelUpHttpContent,
  withDelayedSaves,
} from './support-http';
import {
  type CombinedServer,
  createPlayer,
  joinAndLevelUp,
  listedLevel,
  startCombinedServer,
} from './support-leave';

/**
 * Finding 7 (M4.2 §7.2): right after "Opustit svět" the character list must show the level the
 * leave save writes. The zone room and the HTTP API share one CharacterSaveBarrier (app.ts); the
 * room holds the account from the despawn until the leave save settled and `GET /api/characters`
 * waits for it. The repository delays every save, so without the barrier the list would be stale.
 */
const SAVE_DELAY_MS = 400;
const TEST_TIMEOUT_MS = 20_000;

let harness: ApiHarness;
let server: CombinedServer;
let barrier: CharacterSaveBarrier;
let savesDone: () => number;

beforeAll(async () => {
  harness = createApiHarness();
  const content = levelUpHttpContent();
  const slow = withDelayedSaves(harness.characters, SAVE_DELAY_MS);
  savesDone = slow.savesDone;
  barrier = new CharacterSaveBarrier();
  server = await startCombinedServer(
    testDeps({
      api: { ...harness.deps, content, characters: slow.repository },
      zoneId: TEST_ZONE.id,
      content,
      tokens: harness.deps.tokens,
      characters: slow.repository,
      metrics: harness.metrics,
      saveBarrier: barrier,
      saveRetryDelaysMs: [50, 50],
    }),
  );
});
afterAll(async () => {
  await server.colyseus.shutdown();
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('GET /api/characters right after leaving the world (M4.2 finding 7)', () => {
  it(
    'returns the level the character reached in the room, not the stale one',
    async () => {
      const player = await createPlayer(server, 'Lovkyne');
      expect(await listedLevel(server, player)).toBe(1);
      const room = await joinAndLevelUp(server, player);

      const savesBefore = savesDone();
      await room.leave();
      // The leave save (next tick + SAVE_DELAY_MS) has not finished yet: the race of finding 7.
      expect(savesDone()).toBe(savesBefore);
      const started = Date.now();
      expect(await listedLevel(server, player)).toBe(2);
      expect(savesDone()).toBe(savesBefore + 1);
      expect(Date.now() - started).toBeLessThan(LEAVE_SAVE_WAIT_MS);
      expect(barrier.holdsOf(player.accountId)).toBe(0);
    },
    TEST_TIMEOUT_MS,
  );

  it('waits only for its own account and at most LEAVE_SAVE_WAIT_MS', async () => {
    const held = await createPlayer(server, 'Cekatel');
    const other = await createPlayer(server, 'Nezdrzen');
    const { accountId } = held;
    const release = barrier.hold(accountId);
    try {
      // Another account is never delayed by this hold.
      const otherStarted = Date.now();
      expect(await listedLevel(server, other)).toBe(1);
      expect(Date.now() - otherStarted).toBeLessThan(LEAVE_SAVE_WAIT_MS / 2);

      let answered = false;
      const pending = listedLevel(server, held).then((level) => {
        answered = true;
        return level;
      });
      await sleep(300);
      expect(answered).toBe(false);
      release();
      await expect(pending).resolves.toBe(1);
    } finally {
      release();
    }

    // A hold that is never released (stuck save): the list is served after the timeout.
    const stuck = barrier.hold(accountId);
    try {
      const started = Date.now();
      expect(await listedLevel(server, held)).toBe(1);
      const waited = Date.now() - started;
      expect(waited).toBeGreaterThanOrEqual(LEAVE_SAVE_WAIT_MS - 50);
      expect(waited).toBeLessThan(LEAVE_SAVE_WAIT_MS + 1500);
    } finally {
      stuck();
    }
  }, 10_000);

  it(
    'releases the hold when the leave save fails (no lasting wait)',
    async () => {
      const player = await createPlayer(server, 'Smolar');
      const room = await joinAndLevelUp(server, player);
      const { accountId } = player;
      const failing = vi
        .spyOn(harness.characters, 'saveState')
        .mockRejectedValue(new Error('database unavailable'));
      try {
        await room.leave();
        expect(barrier.holdsOf(accountId)).toBe(1);
        const started = Date.now();
        // After the last try the failed save settles the hold: the list (still level 1) comes without the timeout.
        expect(await listedLevel(server, player)).toBe(1);
        expect(Date.now() - started).toBeLessThan(LEAVE_SAVE_WAIT_MS);
        expect(barrier.holdsOf(accountId)).toBe(0);
      } finally {
        failing.mockRestore();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
