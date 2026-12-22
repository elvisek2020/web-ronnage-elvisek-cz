/**
 * P1.2 × M5 (docs/milestones/M5.md §15, P1.2.md §5.2): the maintenance drain waits for in-flight
 * inventory transactions before it closes the connections. A slow in-memory InventoryService
 * (apply delay) holds a destroy transaction open across the shutdown time: the `error` 4010 only
 * arrives after the transaction committed (ledger row written), and a fresh join after the cancel
 * sees the committed state. Ground loot is not persisted (ADR 0028) and is not covered here.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import { ERROR_CODES, type InventoryMessage, type SelfMessage } from '@ronnage/protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { inventoryRulesOf } from '../src/inventory';
import {
  createMemoryInventoryRepository,
  type MemoryInventoryRepository,
} from '../src/persistence/memory-inventory';
import { testContent, testDeps } from './fixtures';
import {
  eventually,
  FakeMaintenanceMonitor,
  INV_ITEMS,
  joinAs,
  type Player,
  playerOf,
  type RoomHarness,
  startRoomServer,
  withInventoryContent,
} from './support-room';

const CONTENT: ContentBundle = withInventoryContent(testContent());
/** Longer than the time until the shutdown, shorter than the drain timeout (5 s). */
const APPLY_DELAY_MS = 1500;

let harness: RoomHarness;
let monitor: FakeMaintenanceMonitor;
let repository: MemoryInventoryRepository;

beforeAll(async () => {
  monitor = new FakeMaintenanceMonitor();
  repository = createMemoryInventoryRepository(inventoryRulesOf(CONTENT));
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({
      tokens,
      characters,
      content: CONTENT,
      inventory: repository,
      maintenance: monitor,
      maintenanceDrainTimeoutS: 5,
    }),
  );
});
afterEach(async () => {
  monitor.set(null);
  repository.setApplyDelayMs(0);
  await harness.colyseus.cleanup();
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

describe('ZoneRoom maintenance drain with inventory transactions', () => {
  it('closes only after the in-flight transaction committed', async () => {
    const character = harness.characters.add({ name: 'Udrzbar' });
    const player = await joinAs(harness, character);
    const { entityId } = await player.log.next<SelfMessage>('self');
    const inventory = await player.log.next<InventoryMessage>('inventory');
    await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
    const axe = inventory.items.find((item) => item.itemId === INV_ITEMS.axe);
    expect(axe).toBeDefined();

    const destroyed = () =>
      repository.ledger.some(
        (row) =>
          row.characterId === character.id &&
          row.instanceId === axe!.instanceId &&
          row.reason === 'destroy',
      );
    const committedAtError: boolean[] = [];
    player.room.onMessage('error', (payload: unknown) => {
      committedAtError.push(destroyed());
      player.log.messages.push({ type: 'error', payload });
    });

    repository.setApplyDelayMs(APPLY_DELAY_MS);
    const sentAt = Date.now();
    player.room.send('item_destroy', { instanceId: axe!.instanceId });
    // The transaction starts with the next step; the shutdown comes well before it finishes.
    monitor.open(Date.now() + 300, 'update');

    const error = await player.log.next<{ code: number }>('error');
    expect(error.code).toBe(ERROR_CODES.maintenance.code);
    expect(committedAtError).toEqual([true]);
    expect(Date.now() - sentAt).toBeGreaterThanOrEqual(APPLY_DELAY_MS);

    // After the cancel the character joins again and the DB state is the committed one.
    monitor.set(null);
    repository.setApplyDelayMs(0);
    // The drain finishes (draining flag) shortly after the close: retry like the P1.2 test.
    let again: Player | null = null;
    await eventually(async () => {
      again = await joinAs(harness, character);
    });
    const after = await again!.log.next<InventoryMessage>('inventory');
    expect(after.items.some((item) => item.instanceId === axe!.instanceId)).toBe(false);
    expect(after.revision).toBe(inventory.revision + 1);
    await again!.room.leave();
  });
});
