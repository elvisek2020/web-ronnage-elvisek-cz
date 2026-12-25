/** `CharacterSummary.gear` (M6.5, ADR 0084): the lobby draws what a character really holds and wears. */
import { CharacterListResponseSchema } from '@ronnage/protocol';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { createCharacterService } from '../src/characters/service';
import { inventoryRulesOf } from '../src/inventory';
import { createMemoryCharacterRepository } from '../src/persistence/memory';
import { createMemoryInventoryRepository } from '../src/persistence/memory-inventory';
import { loadJoinInventory } from '../src/rooms/zone-inventory';
import { INV_ITEMS } from './support-room';
import { httpTestContent } from './support-http';
import { withCap } from './support-worn';

const ACCOUNT = '00000000-0000-4000-8000-0000000000a1';
async function setup() {
  const content = withCap(httpTestContent(), [INV_ITEMS.draught, INV_ITEMS.axe]);
  const characters = createMemoryCharacterRepository();
  const inventory = createMemoryInventoryRepository(inventoryRulesOf(content));
  const service = createCharacterService({ characters, content, inventory });
  const created = await characters.create(
    {
      accountId: ACCOUNT,
      name: 'Lada',
      nameKey: 'lada',
      classId: 'class.warden',
      zoneId: 'zone.test',
      x: 0,
      z: 0,
      hp: 10,
      mp: 5,
    },
    3,
  );
  if (!created.ok) throw new Error('create failed');
  const { character } = created;
  /** As the client reads it. */
  const gear = async (from = service) =>
    CharacterListResponseSchema.parse(await from.list(ACCOUNT)).characters[0]?.gear;
  const enter = () => loadJoinInventory(inventory, content, character);
  const played = () =>
    characters.saveState({
      ...character,
      characterId: character.id,
      expectedVersion: 1,
      leftWorld: true,
    });
  return { content, characters, inventory, character, gear, enter, played };
}

describe('gear in the list of characters', () => {
  it('a new character is seen in the starter kit it is going to get, and then in the same one', async () => {
    const { gear, enter, played } = await setup();
    const kit = { weapon: INV_ITEMS.club, offhand: '', worn: 'test_cap,,,,' };
    expect(await gear()).toEqual(kit);
    // Gone before the zone saved it once.
    await enter();
    expect(await gear()).toEqual(kit);
    await played();
    expect(await gear()).toEqual(kit);
  });

  it('follows the body: taken off is taken off, also everything', async () => {
    const { inventory, character, gear, enter, played } = await setup();
    const bag = await enter();
    await played();
    const instanceOf = (slot: string) => bag!.items.find((item) => item.slot === slot)!.instanceId;
    const off = (from: string, to: string, expectedRevision: number) =>
      inventory.apply({
        characterId: character.id,
        reason: 'unequip',
        expectedRevision,
        ops: [{ op: 'move', instanceId: instanceOf(from), from, to }],
      });
    expect(await off('equip:right_hand', 'bag:7', 1)).toMatchObject({ ok: true });
    expect(await gear()).toEqual({ weapon: '', offhand: '', worn: 'test_cap,,,,' });
    expect(await off('equip:head', 'bag:8', 2)).toMatchObject({ ok: true });
    expect(await gear()).toEqual({ weapon: '', offhand: '', worn: '' });
  });

  it('a failed read costs the pictures, never the list', async () => {
    const { content, characters, inventory, gear } = await setup();
    const lines: string[] = [];
    const logger = pino({}, { write: (line: string) => void lines.push(line) });
    const service = createCharacterService({ characters, content, inventory, logger });
    inventory.failNext('db_error');
    expect((await service.list(ACCOUNT)).characters).toMatchObject([{ name: 'Lada' }]);
    inventory.failNext('db_error');
    expect(await gear(service)).toBeUndefined();
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('equipment of the character list not read');
    expect(await gear(service)).toBeDefined();
  });

  it('without the inventory (HTTP-only) the list does not say', async () => {
    const { content, characters, gear } = await setup();
    expect(await gear(createCharacterService({ characters, content }))).toBeUndefined();
  });
});
