import {
  ERROR_CODES,
  type HotbarMessage,
  type HotbarRejectedMessage,
  type SelfMessage,
} from '@ronnage/protocol';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createMemoryHotbarRepository,
  type MemoryHotbarRepository,
} from '../src/persistence/memory-hotbars';
import { testDeps } from './fixtures';
import {
  counterValue,
  eventually,
  INV_ITEM_TEMPLATES,
  INV_ITEMS,
  joinAs,
  type Player,
  playerOf,
  type RoomHarness,
  startRoomServer,
} from './support-room';
import { DEFAULT_BAR, OTHER_CLASS_ID, SKILL, SKILL_ZONE, skillContent } from './support-skills';

/**
 * The server-side action bar through the room (M7.md §8.3, ADR 0032): `hotbar` after the spawn,
 * `hotbar_set` validated and saved one after another per character, `hotbar_rejected` reasons,
 * the bar survives a relog and a takeover, a failed save leaves it unchanged, a failed load gives
 * the default bar. Independent of the sim's skill bodies.
 */
const ZONE = SKILL_ZONE.id;
const TOWN = SKILL_ZONE.spawn_point;
const TIMEOUT_MS = 20_000;

let harness: RoomHarness;
let hotbars: MemoryHotbarRepository;

beforeAll(async () => {
  hotbars = createMemoryHotbarRepository();
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({
      tokens,
      characters,
      zoneId: ZONE,
      // M4.10: the M5 test items (draught = usable, blade/hide = not usable) for item slots.
      content: { ...skillContent(), items: INV_ITEM_TEMPLATES },
      hotbars,
      reconnectWindowS: 0,
    }),
  );
});
beforeEach(() => {
  hotbars.failLoads = false;
  hotbars.failSaves = false;
});
afterEach(async () => {
  await harness.colyseus.cleanup();
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

type Joined = Player & { self: number; characterId: string };

let names = 0;

function addCharacter(classId?: string) {
  names += 1;
  return harness.characters.add({
    name: `Listar${names}`,
    zoneId: ZONE,
    x: TOWN.x,
    z: TOWN.z,
    ...(classId ? { classId } : {}),
  });
}

async function joinCharacter(character: ReturnType<typeof addCharacter>): Promise<Joined> {
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
  return { ...player, self: entityId, characterId: character.id };
}

const HEALING = { type: 'draught', id: 'healing' } as const;

describe('ZoneRoom hotbar (M7)', () => {
  it(
    'sends the default bar after the spawn without writing it',
    async () => {
      const character = addCharacter();
      const player = await joinCharacter(character);
      await expect(player.log.next<HotbarMessage>('hotbar')).resolves.toEqual({
        slots: DEFAULT_BAR,
      });
      expect(hotbars.rows.has(character.id)).toBe(false);
      await player.room.leave();
    },
    TIMEOUT_MS,
  );

  it(
    'sets and clears slots, answering with the whole bar each time',
    async () => {
      const okBefore = await counterValue(harness.deps.metrics.hotbarSets, { result: 'ok' });
      const character = addCharacter();
      const player = await joinCharacter(character);
      await player.log.next('hotbar');

      player.room.send('hotbar_set', { slot: 4, entry: { type: 'draught', id: 'healing' } });
      await expect(player.log.next<HotbarMessage>('hotbar', 2)).resolves.toEqual({
        slots: [DEFAULT_BAR[0], DEFAULT_BAR[1], DEFAULT_BAR[2], DEFAULT_BAR[3], HEALING],
      });
      player.room.send('hotbar_set', { slot: 3, entry: null });
      await expect(player.log.next<HotbarMessage>('hotbar', 3)).resolves.toEqual({
        slots: [DEFAULT_BAR[0], DEFAULT_BAR[1], DEFAULT_BAR[2], null, HEALING],
      });
      // A not yet learned class skill (level 5) is allowed.
      player.room.send('hotbar_set', { slot: 0, entry: { type: 'skill', id: SKILL.late } });
      await expect(player.log.next<HotbarMessage>('hotbar', 4)).resolves.toEqual({
        slots: [{ type: 'skill', id: SKILL.late }, DEFAULT_BAR[1], DEFAULT_BAR[2], null, HEALING],
      });
      expect(hotbars.rows.get(character.id)).toEqual([
        { slot: 0, type: 'skill', ref: SKILL.late },
        { slot: 1, type: 'skill', ref: SKILL.guard },
        { slot: 2, type: 'skill', ref: SKILL.bolt },
        { slot: 3, type: 'empty', ref: '' },
        { slot: 4, type: 'action', ref: 'draught_healing' },
      ]);
      expect(player.log.all('hotbar_rejected')).toEqual([]);
      expect(await counterValue(harness.deps.metrics.hotbarSets, { result: 'ok' })).toBe(
        okBefore + 3,
      );
      await player.room.leave();
    },
    TIMEOUT_MS,
  );

  it(
    "refuses another class's skill and slots beyond the bar",
    async () => {
      const before = await counterValue(harness.deps.metrics.hotbarSets, {
        result: 'not_class_skill',
      });
      const character = addCharacter();
      const player = await joinCharacter(character);
      await player.log.next('hotbar');

      player.room.send('hotbar_set', { slot: 2, entry: { type: 'skill', id: SKILL.spark } });
      await expect(player.log.next<HotbarRejectedMessage>('hotbar_rejected')).resolves.toEqual({
        slot: 2,
        reason: 'not_class_skill',
        i18nKey: 'error.hotbar_invalid',
      });
      player.room.send('hotbar_set', { slot: 7, entry: null });
      await expect(player.log.next<HotbarRejectedMessage>('hotbar_rejected', 2)).resolves.toEqual({
        slot: 7,
        reason: 'slot_out_of_range',
        i18nKey: 'error.hotbar_invalid',
      });
      // Malformed payloads never reach the hotbar service (generic invalid message error).
      player.room.send('hotbar_set', { slot: 20, entry: null });
      await expect(player.log.next('error')).resolves.toEqual(ERROR_CODES.invalid_message);
      expect(player.log.all('hotbar')).toHaveLength(1);
      expect(hotbars.rows.has(character.id)).toBe(false);
      expect(
        await counterValue(harness.deps.metrics.hotbarSets, { result: 'not_class_skill' }),
      ).toBe(before + 1);
      await player.room.leave();
    },
    TIMEOUT_MS,
  );

  it(
    'gives the other class its own default bar',
    async () => {
      const player = await joinCharacter(addCharacter(OTHER_CLASS_ID));
      await expect(player.log.next<HotbarMessage>('hotbar')).resolves.toEqual({
        slots: [{ type: 'skill', id: SKILL.spark }, null, null, null, null],
      });
      await player.room.leave();
    },
    TIMEOUT_MS,
  );

  it(
    'keeps the saved bar across a relog and a takeover',
    async () => {
      const character = addCharacter();
      const first = await joinCharacter(character);
      await first.log.next('hotbar');
      first.room.send('hotbar_set', { slot: 2, entry: { type: 'skill', id: SKILL.slow } });
      // Back to back: serialised, so the second never overwrites the first.
      first.room.send('hotbar_set', { slot: 1, entry: null });
      const expected = {
        slots: [
          DEFAULT_BAR[0],
          null,
          { type: 'skill', id: SKILL.slow },
          DEFAULT_BAR[3],
          DEFAULT_BAR[4],
        ],
      };
      await expect(first.log.next<HotbarMessage>('hotbar', 3)).resolves.toEqual(expected);
      await first.room.leave();

      const second = await joinCharacter(character);
      await expect(second.log.next<HotbarMessage>('hotbar')).resolves.toEqual(expected);

      // Takeover: the new connection of the same character gets the bar too.
      const third = await joinCharacter(character);
      await expect(third.log.next<HotbarMessage>('hotbar')).resolves.toEqual(expected);
      await third.room.leave();
    },
    TIMEOUT_MS,
  );

  it(
    'answers unavailable when the save fails and keeps the bar',
    async () => {
      const before = await counterValue(harness.deps.metrics.hotbarSets, { result: 'unavailable' });
      const character = addCharacter();
      const player = await joinCharacter(character);
      await player.log.next('hotbar');
      hotbars.failSaves = true;
      player.room.send('hotbar_set', { slot: 0, entry: null });
      await expect(player.log.next<HotbarRejectedMessage>('hotbar_rejected')).resolves.toEqual({
        slot: 0,
        reason: 'unavailable',
        i18nKey: 'error.hotbar_unavailable',
      });
      expect(player.log.all('hotbar')).toHaveLength(1);
      expect(hotbars.rows.has(character.id)).toBe(false);

      // The in-memory bar is unchanged: the next set starts from the default bar.
      hotbars.failSaves = false;
      player.room.send('hotbar_set', { slot: 1, entry: null });
      await expect(player.log.next<HotbarMessage>('hotbar', 2)).resolves.toEqual({
        slots: [DEFAULT_BAR[0], null, DEFAULT_BAR[2], DEFAULT_BAR[3], DEFAULT_BAR[4]],
      });
      expect(await counterValue(harness.deps.metrics.hotbarSets, { result: 'unavailable' })).toBe(
        before + 1,
      );
      await player.room.leave();
    },
    TIMEOUT_MS,
  );

  it(
    'joins with the default bar when loading fails',
    async () => {
      const character = addCharacter();
      await hotbars.save(character.id, [null, null, null, null, null], 5);
      hotbars.failLoads = true;
      const player = await joinCharacter(character);
      await expect(player.log.next<HotbarMessage>('hotbar')).resolves.toEqual({
        slots: DEFAULT_BAR,
      });
      await player.room.leave();
    },
    TIMEOUT_MS,
  );
});

describe('ZoneRoom hotbar items (M4.10, ADR 0036)', () => {
  const DRAUGHT = { type: 'item', id: INV_ITEMS.draught } as const;

  it(
    'puts a usable item on the bar and keeps it across a relog',
    async () => {
      const okBefore = await counterValue(harness.deps.metrics.hotbarSets, { result: 'ok' });
      const character = addCharacter();
      const first = await joinCharacter(character);
      await first.log.next('hotbar');
      first.room.send('hotbar_set', { slot: 4, entry: DRAUGHT });
      const expected = {
        slots: [DEFAULT_BAR[0], DEFAULT_BAR[1], DEFAULT_BAR[2], DEFAULT_BAR[3], DRAUGHT],
      };
      await expect(first.log.next<HotbarMessage>('hotbar', 2)).resolves.toEqual(expected);
      expect(hotbars.rows.get(character.id)?.[4]).toEqual({
        slot: 4,
        type: 'item',
        ref: INV_ITEMS.draught,
      });
      expect(await counterValue(harness.deps.metrics.hotbarSets, { result: 'ok' })).toBe(
        okBefore + 1,
      );
      await first.room.leave();

      // The item stays on the bar even though nobody checks the bag (greyed out by the client at 0).
      const second = await joinCharacter(character);
      await expect(second.log.next<HotbarMessage>('hotbar')).resolves.toEqual(expected);
      await second.room.leave();
    },
    TIMEOUT_MS,
  );

  it(
    'refuses equipment and materials (not_usable) and unknown items (invalid)',
    async () => {
      const notUsableBefore = await counterValue(harness.deps.metrics.hotbarSets, {
        result: 'not_usable',
      });
      const invalidBefore = await counterValue(harness.deps.metrics.hotbarSets, {
        result: 'invalid',
      });
      const character = addCharacter();
      const player = await joinCharacter(character);
      await player.log.next('hotbar');

      player.room.send('hotbar_set', { slot: 2, entry: { type: 'item', id: INV_ITEMS.blade } });
      await expect(player.log.next<HotbarRejectedMessage>('hotbar_rejected')).resolves.toEqual({
        slot: 2,
        reason: 'not_usable',
        i18nKey: 'error.hotbar_not_usable',
      });
      player.room.send('hotbar_set', { slot: 2, entry: { type: 'item', id: INV_ITEMS.hide } });
      await expect(player.log.next<HotbarRejectedMessage>('hotbar_rejected', 2)).resolves.toEqual({
        slot: 2,
        reason: 'not_usable',
        i18nKey: 'error.hotbar_not_usable',
      });
      player.room.send('hotbar_set', { slot: 3, entry: { type: 'item', id: 'item.no_such' } });
      await expect(player.log.next<HotbarRejectedMessage>('hotbar_rejected', 3)).resolves.toEqual({
        slot: 3,
        reason: 'invalid',
        i18nKey: 'error.invalid_message',
      });
      // The currency id is not an item id: refused by the schema (generic invalid message).
      player.room.send('hotbar_set', { slot: 3, entry: { type: 'item', id: 'currency.gold' } });
      await expect(player.log.next('error')).resolves.toEqual(ERROR_CODES.invalid_message);

      expect(player.log.all('hotbar')).toHaveLength(1);
      expect(hotbars.rows.has(character.id)).toBe(false);
      expect(await counterValue(harness.deps.metrics.hotbarSets, { result: 'not_usable' })).toBe(
        notUsableBefore + 2,
      );
      expect(await counterValue(harness.deps.metrics.hotbarSets, { result: 'invalid' })).toBe(
        invalidBefore + 1,
      );
      await player.room.leave();
    },
    TIMEOUT_MS,
  );

  it(
    'shows an item row whose item is no longer usable as an empty slot',
    async () => {
      const character = addCharacter();
      await hotbars.save(
        character.id,
        [
          DRAUGHT,
          { type: 'item', id: INV_ITEMS.blade },
          { type: 'item', id: 'item.removed_from_content' },
          null,
          null,
        ],
        5,
      );
      const player = await joinCharacter(character);
      await expect(player.log.next<HotbarMessage>('hotbar')).resolves.toEqual({
        slots: [DRAUGHT, null, null, null, null],
      });
      await player.room.leave();
    },
    TIMEOUT_MS,
  );
});
