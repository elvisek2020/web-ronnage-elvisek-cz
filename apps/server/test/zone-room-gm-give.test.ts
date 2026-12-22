/**
 * M5 GM `/gm give` through the zone room (docs/milestones/M5.md §6.6): role re-read, audit row
 * first, the grant goes through the sim (`inventory.grant`) and ONE InventoryService transaction
 * (ledger reason `gm_grant`, `source_ref` `gm:<audit id>`); `given` only after the commit; self
 * allowed and no rank protection; unknown ids `unknown_item`; a full bag or a DB failure
 * `give_failed` (plus a failure audit row).
 */
import type { ContentBundle } from '@ronnage/content-schema';
import type {
  GmCommandPayload,
  GmResultMessage,
  InventoryDeltaMessage,
  InventoryMessage,
  SelfMessage,
} from '@ronnage/protocol';
import { INVENTORY_COMMANDS } from '@ronnage/sim';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { CharacterRecord } from '../src/characters/types';
import { inventoryRulesOf } from '../src/inventory';
import type { AccountRole } from '../src/moderation/types';
import {
  createMemoryInventoryRepository,
  type MemoryInventoryRepository,
} from '../src/persistence/memory-inventory';
import {
  createMemoryModerationRepository,
  type MemoryModerationRepository,
} from '../src/persistence/memory-moderation';
import { testContent, testDeps } from './fixtures';
import {
  counterValue,
  eventually,
  INV_ITEMS,
  joinAs,
  type Player,
  playerOf,
  type RoomHarness,
  simImplements,
  startRoomServer,
  withInventoryContent,
} from './support-room';

const CONTENT: ContentBundle = withInventoryContent(testContent());
const COIN = CONTENT.balance.currency.id;
const SIM_READY = simImplements(CONTENT, INVENTORY_COMMANDS.grant);

let harness: RoomHarness;
let moderation: MemoryModerationRepository;
let repository: MemoryInventoryRepository;

beforeAll(async () => {
  moderation = createMemoryModerationRepository();
  repository = createMemoryInventoryRepository(inventoryRulesOf(CONTENT));
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({ tokens, characters, content: CONTENT, moderation, inventory: repository }),
  );
});
afterEach(async () => {
  await harness.colyseus.cleanup();
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** The transport limit of `gm_command` is 2/s. */
const PACE_MS = 550;

type Joined = Player & { self: number; character: CharacterRecord; inventory: InventoryMessage };

let counter = 0;
function uniqueName(base: string): string {
  counter += 1;
  return `${base}${String.fromCharCode(96 + counter)}`;
}

async function joinAt(base: string, x: number, z: number, role?: AccountRole): Promise<Joined> {
  const character = harness.characters.add({ name: uniqueName(base), x, z });
  if (role) moderation.setRole(character.accountId, role);
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  const inventory = await player.log.next<InventoryMessage>('inventory');
  await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
  return { ...player, self: entityId, character, inventory };
}

async function gm(player: Joined, payload: GmCommandPayload): Promise<GmResultMessage> {
  const count = player.log.all('gm_result').length + 1;
  player.room.send('gm_command', payload);
  const result = await player.log.next<GmResultMessage>('gm_result', count);
  await sleep(PACE_MS);
  return result;
}

const auditOf = (accountId: string) =>
  moderation.audit().filter((a) => a.actorAccountId === accountId && a.command === 'give');

describe.skipIf(!SIM_READY)('ZoneRoom GM give', () => {
  it('gives an item through an audited gm_grant transaction', async () => {
    const admin = await joinAt('Rozdavac', 20, 20, 'gm');
    const target = await joinAt('Obdarovany', 22, 20, 'admin');
    const before = await counterValue(harness.deps.metrics.gmCommands, {
      cmd: 'give',
      result: 'ok',
    });

    const result = await gm(admin, {
      cmd: 'give',
      target: target.character.name,
      itemId: INV_ITEMS.hide,
      qty: 3,
    });
    // Rank protection does not apply (an admin target of a gm): giving is harmless.
    expect(result).toEqual({
      cmd: 'give',
      ok: true,
      i18nKey: 'ui.gm.result.given',
      params: { name: target.character.name, qty: 3, item: INV_ITEMS.hide },
    });
    const delta = await target.log.next<InventoryDeltaMessage>('inventory_delta');
    expect(delta).toMatchObject({
      revision: target.inventory.revision + 1,
      reason: 'gm_grant',
      upserted: [{ itemId: INV_ITEMS.hide, qty: 3 }],
      gained: [{ itemId: INV_ITEMS.hide, qty: 3 }],
    });

    const audit = auditOf(admin.character.accountId);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      command: 'give',
      result: 'ok',
      applied: true,
      targetAccountId: target.character.accountId,
      params: { target: target.character.name, itemId: INV_ITEMS.hide, qty: 3 },
    });
    const rows = repository.ledger.filter(
      (row) => row.characterId === target.character.id && row.reason === 'gm_grant',
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.sourceRef === `gm:${audit[0]!.id}`)).toBe(true);
    expect(await counterValue(harness.deps.metrics.gmCommands, { cmd: 'give', result: 'ok' })).toBe(
      before + 1,
    );
  });

  it('allows giving money to oneself', async () => {
    const self = await joinAt('Pokladnik', 30, 30, 'gm');
    expect(
      await gm(self, { cmd: 'give', target: self.character.name, itemId: COIN, qty: 50 }),
    ).toMatchObject({ ok: true, params: { name: self.character.name, qty: 50, item: COIN } });
    const delta = await self.log.next<InventoryDeltaMessage>('inventory_delta');
    expect(delta).toMatchObject({
      reason: 'gm_grant',
      currency: 50,
      gained: [{ itemId: COIN, qty: 50 }],
    });
  });

  it('answers unknown_item for an unknown item id (audited, nothing granted)', async () => {
    const admin = await joinAt('Hledac', 40, 40, 'gm');
    expect(
      await gm(admin, {
        cmd: 'give',
        target: admin.character.name,
        itemId: 'item.no_such_thing',
        qty: 1,
      }),
    ).toMatchObject({ ok: false, reason: 'unknown_item', params: { name: 'item.no_such_thing' } });
    expect(auditOf(admin.character.accountId)).toMatchObject([
      { result: 'unknown_item', applied: false },
    ]);
    expect(admin.log.all('inventory_delta')).toEqual([]);
  });

  it('answers give_failed when the bag is full or the transaction fails', async () => {
    const admin = await joinAt('Plnic', 50, 50, 'gm');
    // 20 bag places, 2 taken by the starter kit: 25 unstackable axes never fit.
    expect(
      await gm(admin, {
        cmd: 'give',
        target: admin.character.name,
        itemId: INV_ITEMS.axe,
        qty: 25,
      }),
    ).toEqual({
      cmd: 'give',
      ok: false,
      reason: 'give_failed',
      i18nKey: 'ui.gm.result.give_failed',
    });

    repository.failNext('db_error');
    expect(
      await gm(admin, {
        cmd: 'give',
        target: admin.character.name,
        itemId: INV_ITEMS.hide,
        qty: 1,
      }),
    ).toMatchObject({ ok: false, reason: 'give_failed' });
    expect(admin.log.all('inventory_delta')).toEqual([]);
    expect(auditOf(admin.character.accountId).map((a) => [a.result, a.applied])).toEqual([
      ['ok', true],
      ['give_failed', false],
      ['ok', true],
      ['give_failed', false],
    ]);
  });

  it('refuses a player (forbidden, not audited)', async () => {
    const player = await joinAt('Nenasytny', 60, 60);
    expect(
      await gm(player, { cmd: 'give', target: player.character.name, itemId: COIN, qty: 999 }),
    ).toMatchObject({ ok: false, reason: 'forbidden' });
    expect(auditOf(player.character.accountId)).toEqual([]);
  });
});
