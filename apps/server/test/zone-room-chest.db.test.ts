/**
 * M6.5 chests: the real room on PostgreSQL (ADR 0083). Two characters of one account move things at the same time, one of them loses
 * its connection behind a move; then `inventory verify` is clean and everybody sees what the database has. What the repository does
 * under load is in chest.db.test.ts and chest-races.db.test.ts, what the room says in zone-room-chest.test.ts.
 */
import type {
  ChestOpenMessage,
  ChestSide,
  InventoryItemView,
  InventoryMessage,
} from '@ronnage/protocol';
import { TEST_TRADER_ID, withTestChests, withTestPeople } from '@ronnage/sim/testing';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CharacterRecord } from '../src/characters/types';
import { inventoryRulesOf } from '../src/inventory';
import {
  createAccountRepository,
  createCharacterRepository,
  createDatabase,
  createInventoryAdminRepository,
  createInventoryRepository,
  type Database,
} from '../src/persistence';
import { TEST_CLASS, TEST_ZONE, testContent, testDeps } from './fixtures';
import { BadDays, chestStorm } from './support-chest-storm';
import { createOwnDatabase, MIGRATIONS_DIR, type OwnDatabase } from './support-db';
import { testEmail } from './support-http';
import { eventually, joinAs, type Player, type RoomHarness, startRoomServer } from './support-room';

const url = process.env.DATABASE_URL;
const npcId = TEST_TRADER_ID;
const PELT = 'item.trade_pelt';
const MACE = 'item.trade_mace';
const CONTENT = withTestChests(withTestPeople(testContent(), TEST_ZONE.id));
const MOVES = 10;
const bad = new BadDays();

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.skipIf(!url)('ZoneRoom chests with PostgreSQL', () => {
  let own: OwnDatabase;
  let database: Database;
  let harness: RoomHarness;

  beforeAll(async () => {
    own = await createOwnDatabase(url!, 'room_chest');
    database = createDatabase(own.url);
    await database.migrate(MIGRATIONS_DIR);
    harness = await startRoomServer(({ tokens }) =>
      testDeps({
        tokens,
        characters: createCharacterRepository(database.db),
        content: CONTENT,
        inventory: bad.over(createInventoryRepository(database.db, inventoryRulesOf(CONTENT))),
      }),
    );
  }, 60_000);
  afterAll(async () => {
    await harness?.colyseus.cleanup();
    await harness?.colyseus.shutdown();
    await database?.close();
    await own?.drop();
  });

  /** Level 6, beside the keeper, with 9 pelts, a mace and 40 gold. */
  async function newCharacter(accountId: string): Promise<CharacterRecord> {
    const characters = createCharacterRepository(database.db);
    const name = `Truhlar${[...randomBytes(6)].map((byte) => 'abcdefghijklmnop'[byte % 16]).join('')}`;
    const at = { zoneId: TEST_ZONE.id, x: 56, z: 50, hp: 100, mp: 50 };
    const made = await characters.create(
      { accountId, name, nameKey: name.toLowerCase(), classId: TEST_CLASS.id, ...at },
      3,
    );
    if (!made.ok) throw new Error(`character: ${made.reason}`);
    const { id, version } = made.character;
    const saved = await characters.saveState({
      ...{ characterId: id, expectedVersion: version, heading: 0, leftWorld: false },
      ...{ ...at, level: 6, xp: 0, sp: 0 },
    });
    if (!saved.ok) throw new Error(`save: ${saved.reason}`);
    const inventory = createInventoryRepository(database.db, inventoryRulesOf(CONTENT));
    const bag = await inventory.load(id, []);
    const granted = await inventory.apply({
      characterId: id,
      reason: 'gm_grant',
      expectedRevision: bag!.revision,
      ops: [
        { op: 'create', itemId: PELT, qty: 9, slot: 'bag:0' },
        { op: 'create', itemId: MACE, qty: 1, slot: 'bag:1' },
        { op: 'currency', delta: 40 },
      ],
    });
    if (!granted.ok) throw new Error(`grant: ${granted.reason}`);
    return (await characters.findOwned(accountId, id))!;
  }

  async function open(player: Player): Promise<ChestOpenMessage> {
    const count = player.log.all('chest_open').length + 1;
    player.room.send('npc_interact', { npcId, seq: 1, open: 'chest' });
    return player.log.next<ChestOpenMessage>('chest_open', count);
  }
  async function enter(character: CharacterRecord) {
    const player = await joinAs(harness, character);
    await player.log.next('self');
    const bag = await player.log.next<InventoryMessage>('inventory');
    return { ...player, bag };
  }

  it('two characters at once, one leaves behind its move: clean, and all see the same', async () => {
    const account = await createAccountRepository(database.db).create({
      email: testEmail('roomchest'),
      passwordHash: 'x',
    });
    if (!account.ok) throw new Error('account not created');
    const twins = [
      await newCharacter(account.account.id),
      await newCharacter(account.account.id),
    ] as const;

    await Promise.all(
      twins.map(async (character, n) => {
        const player = await enter(character);
        const { shared } = await open(player);
        const pelts = player.bag.items.find(({ itemId }) => itemId === PELT)!;
        for (let i = 0; i < MOVES; i++) {
          const answers = () =>
            player.log.all('chest_rejected').length +
            player.log.all<{ mine: boolean }>('chest_delta').filter(({ mine }) => mine).length;
          const before = answers();
          const things = shared.items.concat(
            player.log
              .all<{ upserted: InventoryItemView[] }>('chest_delta')
              .flatMap(({ upserted }) => upserted),
          );
          const thing = things.at(-1);
          // Now and then the thing is gone already: `changed` or `not_found`, both are an answer.
          if (i % 2 === 0 || !thing) {
            const lines = [{ instanceId: pelts.instanceId, qty: 1 }];
            player.room.send('chest_put', { npcId, chest: 'shared', lines, gold: 1 });
          } else {
            const lines = [{ instanceId: thing.instanceId, qty: 1 }];
            player.room.send('chest_take', { npcId, chest: 'shared', lines });
          }
          await eventually(() => expect(answers()).toBeGreaterThan(before));
          await sleep(500);
        }
        if (n === 0) {
          const mace = player.bag.items.find(({ itemId }) => itemId === MACE)!;
          const lines = [{ instanceId: mace.instanceId, qty: 1 }];
          player.room.send('chest_put', { npcId, chest: 'own', lines });
          await sleep(120);
        }
        await player.room.leave(true);
      }),
    );

    const admin = createInventoryAdminRepository(database.db);
    await eventually(async () => {
      const { own: chest } = (await admin.chestsOf(twins[0].id))!;
      expect(chest?.items).toMatchObject([{ itemId: MACE, qty: 1 }]);
    });
    const report = await admin.verify();
    expect(report.ok, JSON.stringify(report)).toBe(true);
    expect(report.transactions.checked).toBeGreaterThan(4);

    const seen: ChestSide[] = [];
    for (const character of twins) {
      const player = await enter(character);
      const opened = await open(player);
      const inDatabase = (await admin.chestsOf(character.id))!;
      expect(opened.own).toMatchObject({ items: inDatabase.own!.items });
      expect(opened.shared).toMatchObject({
        revision: inDatabase.shared!.revision,
        currency: inDatabase.shared!.currency,
        items: inDatabase.shared!.items,
      });
      seen.push(opened.shared);
      await player.room.leave(true);
    }
    expect(seen[0]).toEqual(seen[1]);
    expect(seen[0]?.currency).toBeGreaterThan(0);
  }, 60_000);

  it('a storm: rubbish, lost answers and lost connections; then clean, and the pictures are true', async () => {
    const accounts = createAccountRepository(database.db);
    const [mine, other] = await Promise.all(
      ['storm', 'stranger'].map(async (name) => {
        const made = await accounts.create({ email: testEmail(name), passwordHash: 'x' });
        if (!made.ok) throw new Error('account not created');
        return made.account.id;
      }),
    );
    const players = [
      await newCharacter(mine!),
      await newCharacter(mine!),
      await newCharacter(other!),
    ];
    const stored = createInventoryRepository(database.db, inventoryRulesOf(CONTENT));
    const report = await chestStorm({ harness, npcId, bad, players, stored, lives: 8, seed: 5 });
    expect(report.moved).toBeGreaterThan(10);
    expect(bad.met.lost + bad.met.thrown).toBeGreaterThan(0);

    const admin = createInventoryAdminRepository(database.db);
    const verified = await admin.verify();
    expect(verified.ok, JSON.stringify(verified)).toBe(true);
    // Each brought 9 pelts, a mace and 40 gold: that is what each account still has.
    for (const [own, count] of [
      [players.slice(0, 2), 2],
      [players.slice(2), 1],
    ] as const) {
      const sides = await Promise.all(own.map(({ id }) => stored.openChests(id)));
      const all = [...sides.flatMap((side) => [side!.bag, side!.own]), sides[0]!.shared];
      const pieces = (itemId: string) =>
        all.flatMap(({ items }) => items.filter((item) => item.itemId === itemId));
      expect(pieces(PELT).reduce((sum, { qty }) => sum + qty, 0)).toBe(9 * count);
      expect(new Set(pieces(MACE).map(({ instanceId }) => instanceId)).size).toBe(count);
      expect(pieces(MACE)).toHaveLength(count);
      expect(all.reduce((sum, { currency }) => sum + currency, 0)).toBe(40 * count);
    }
  }, 90_000);
});
