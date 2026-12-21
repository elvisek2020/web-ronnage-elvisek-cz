import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
import { eventually } from './support-room';

/**
 * Finding 7 (M4.2 §7.2), the common case: the player clicks "Opustit svět" right after the kill
 * that gave the level-up. The killing blow keeps the character in combat for
 * `balance.regen.out_of_combat_s` (the content value, 8 s), so the leave starts a combat-logout
 * linger (ADR 0009) instead of a despawn. The room saves the character at the linger start and
 * holds the account until that save settled, so `GET /api/characters` shows the new level at once
 * although the despawn (and its final save) only comes when the linger ends.
 */
const SAVE_DELAY_MS = 400;
const TEST_TIMEOUT_MS = 30_000;

let harness: ApiHarness;
let server: CombinedServer;
let barrier: CharacterSaveBarrier;
let savesDone: () => number;
let outOfCombatS: number;

beforeAll(async () => {
  harness = createApiHarness();
  // null: the default out_of_combat_s of the base balance (no shortened combat timer).
  const content = levelUpHttpContent(null);
  outOfCombatS = content.balance.regen.out_of_combat_s;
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
    }),
  );
});
afterAll(async () => {
  await server.colyseus.shutdown();
});

describe('GET /api/characters right after leaving in combat (M4.2 finding 7)', () => {
  it(
    'shows the new level at once while the character still lingers',
    async () => {
      const player = await createPlayer(server, 'Spechal');
      expect(await listedLevel(server, player)).toBe(1);
      const room = await joinAndLevelUp(server, player, { waitOutOfCombat: false });

      const savesBefore = savesDone();
      await room.leave();
      // The linger-start save is queued (SAVE_DELAY_MS) and holds the account.
      expect(barrier.holdsOf(player.accountId)).toBe(1);
      expect(savesDone()).toBe(savesBefore);
      const started = Date.now();
      expect(await listedLevel(server, player)).toBe(2);
      expect(Date.now() - started).toBeLessThan(LEAVE_SAVE_WAIT_MS);
      expect(savesDone()).toBe(savesBefore + 1);
      expect(barrier.holdsOf(player.accountId)).toBe(0);

      // It really lingered: no despawn save yet (a despawn would save within a tick + delay)…
      await new Promise((resolve) => setTimeout(resolve, SAVE_DELAY_MS * 3));
      expect(savesDone()).toBe(savesBefore + 1);
      // …the despawn and its final save come only after the combat timer.
      await eventually(() => expect(savesDone()).toBe(savesBefore + 2), (outOfCombatS + 4) * 1000);
      expect(await listedLevel(server, player)).toBe(2);
      expect(barrier.holdsOf(player.accountId)).toBe(0);
    },
    TEST_TIMEOUT_MS,
  );
});
