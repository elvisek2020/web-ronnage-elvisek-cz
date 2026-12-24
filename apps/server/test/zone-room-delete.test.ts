/**
 * M4.11 character deletion through the zone room (ADR 0042, docs/milestones/M4.11.md §8.3): the
 * room is the deletion gate's presence source (playing, waiting for a reconnect, lingering after a
 * combat logout = present), a deleted id is refused with 4005 in onAuth (repository or gate
 * tombstone), and a deletion committing between onAuth and onJoin is refused with 4005 in onJoin.
 */
import {
  type CombatEventsMessage,
  ERROR_CODES,
  type MobStateView,
  type SelfMessage,
} from '@ronnage/protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { CharacterDeletionGate } from '../src/characters/presence-gate';
import type { CharacterRecord } from '../src/characters/types';
import { createMemoryHotbarRepository } from '../src/persistence/memory-hotbars';
import { combatContent, COMBAT_ZONE, testDeps, WEAK_MOB, WEAK_MOB_AT } from './fixtures';
import {
  counterValue,
  eventually,
  joinAs,
  mobsOf,
  type Player,
  type RoomHarness,
  startRoomServer,
} from './support-room';

const ZONE = COMBAT_ZONE.id;
const TOWN = COMBAT_ZONE.spawn_point;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let harness: RoomHarness;
const gate = new CharacterDeletionGate();
/** Character ids whose deletion commits while their join loads the action bar (after onAuth's check). */
const deleteDuringAuth = new Set<string>();

beforeAll(async () => {
  const bars = createMemoryHotbarRepository();
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({
      tokens,
      characters,
      zoneId: ZONE,
      content: combatContent(),
      reconnectWindowS: 30,
      characterGate: gate,
      hotbars: {
        load: (characterId) => {
          if (deleteDuringAuth.has(characterId)) {
            const finish = gate.tryBeginDelete(characterId);
            harness.characters.deleted.add(characterId);
            finish?.(true);
          }
          return bars.load(characterId);
        },
        save: (characterId, slots) => bars.save(characterId, slots),
      },
    }),
  );
});
afterEach(async () => {
  await harness.colyseus.cleanup();
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

let names = 0;
function add(x: number = TOWN.x, z: number = TOWN.z): CharacterRecord {
  names += 1;
  return harness.characters.add({ name: `Mazani${names}`, zoneId: ZONE, x, z });
}

async function join(character: CharacterRecord): Promise<Player & { self: number }> {
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  return { ...player, self: entityId };
}

const notFoundJoins = () =>
  counterValue(harness.deps.metrics.zoneJoins, { result: 'character_not_found' });

describe('ZoneRoom and character deletion (M4.11)', () => {
  it('reports a playing character as present and frees it after a normal leave', async () => {
    const character = add();
    const player = await join(character);
    expect(gate.isPresent(character.id)).toBe(true);
    expect(gate.tryBeginDelete(character.id)).toBeNull();
    await player.room.leave();
    await eventually(() => expect(gate.isPresent(character.id)).toBe(false));
    expect(gate.enteredAtMs(character.id)).toBeNull();
  });

  it('a character waiting for a reconnect is present, with the time it came in', async () => {
    const character = add(TOWN.x, TOWN.z + 2);
    const before = Date.now();
    const player = await join(character);
    const enteredAt = gate.enteredAtMs(character.id);
    expect(enteredAt).toBeGreaterThanOrEqual(before);
    expect(enteredAt).toBeLessThanOrEqual(Date.now());
    void player.room.leave(false); // drop without consent: the room waits 30 s
    await sleep(300);
    expect(gate.isPresent(character.id)).toBe(true);
    // A page reload before the first save: the lobby still learns that it was played last.
    expect(harness.characters.savesOf(character.id)).toHaveLength(0);
    expect(gate.enteredAtMs(character.id)).toBe(enteredAt);
    expect(gate.tryBeginDelete(character.id)).toBeNull();
  });

  it('a character lingering after a combat logout is present', async () => {
    const character = add(WEAK_MOB_AT.x + 2, WEAK_MOB_AT.z);
    const fighter = await join(character);
    let mob: MobStateView | undefined;
    await eventually(() => {
      mob = mobsOf(fighter.room).find((m) => m.templateId === WEAK_MOB.id && !m.dead);
      expect(mob).toBeDefined();
    });
    fighter.room.send('attack', { entityId: mob!.id, seq: 1 });
    await eventually(
      () =>
        expect(
          fighter.log.all<CombatEventsMessage>('combat_events').flatMap((m) => m.events),
        ).toContainEqual(expect.objectContaining({ src: fighter.self })),
      8000,
    );
    await fighter.room.leave();
    await sleep(300);
    expect(gate.isPresent(character.id)).toBe(true);
    expect(gate.tryBeginDelete(character.id)).toBeNull();
  }, 15_000);

  it('refuses a join of a deleted id with 4005 (repository and gate tombstone)', async () => {
    const deleted = add();
    harness.characters.deleted.add(deleted.id);
    const before = await notFoundJoins();
    await expect(joinAs(harness, deleted)).rejects.toMatchObject({
      code: ERROR_CODES.character_not_found.code,
    });

    // Committed in this process while the repository still answers (the transaction is running).
    const committing = add();
    const finish = gate.tryBeginDelete(committing.id);
    await expect(joinAs(harness, committing)).rejects.toMatchObject({
      code: ERROR_CODES.character_not_found.code,
    });
    finish?.(false); // rolled back: the character may join again
    const player = await join(committing);
    expect(gate.isPresent(committing.id)).toBe(true);
    await player.room.leave();
    expect(await notFoundJoins()).toBe(before + 2);
  });

  it('a character the operator restored in the DB enters without a server restart', async () => {
    const character = add();
    const finish = gate.tryBeginDelete(character.id);
    harness.characters.deleted.add(character.id);
    finish?.(true);
    await expect(joinAs(harness, character)).rejects.toMatchObject({
      code: ERROR_CODES.character_not_found.code,
    });
    harness.characters.deleted.delete(character.id); // UPDATE character SET deleted_at = NULL
    await sleep(5);
    const player = await join(character);
    expect(gate.isPresent(character.id)).toBe(true);
    await player.room.leave();
  });

  it('refuses the join in onJoin when the deletion committed after onAuth checked', async () => {
    const character = add();
    deleteDuringAuth.add(character.id);
    await expect(joinAs(harness, character)).rejects.toMatchObject({
      code: ERROR_CODES.character_not_found.code,
    });
    await sleep(200);
    expect(gate.isPresent(character.id)).toBe(false);
    expect(harness.characters.savesOf(character.id)).toHaveLength(0);
  });
});
