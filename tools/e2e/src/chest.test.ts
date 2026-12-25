import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  applyChestDelta,
  CHEST_CONTENT,
  CHEST_LIMITS,
  chestLedger,
  freshChestPlayer,
} from './chest';

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../../content/${path}`, import.meta.url)), 'utf8');

describe('chest scenario constants', () => {
  it('match the keeper and the numbers of the chests', () => {
    const { keeper, slots, sharedPutLevel, pelt, hide } = CHEST_CONTENT;
    expect(read('zones/greenhollow.yaml')).toContain(
      `npc: ${keeper.id}, x: ${keeper.x}, z: ${keeper.z},`,
    );
    const file = keeper.id.replace(/^npc\./, '');
    expect(read(`npcs/${file}.yaml`)).toMatch(/^chest: true/m);
    // `talk` of the shop scenario wants the shop in the first row.
    expect(read(`dialogues/${file}.yaml`)).toMatch(/options: &hub\n\s+- \{ id: shop, kind: shop/);
    const [, chest = ''] = read('balance.yaml').split(/^chest:$/m);
    for (const line of [
      'enabled: true',
      `own_slots: ${slots}`,
      `shared_slots: ${slots}`,
      `shared_put_min_level: ${sharedPutLevel}`,
    ])
      expect(chest).toContain(line);
    for (const id of [pelt, hide])
      expect(read(`items/${id.replace(/^item\./, '')}.yaml`)).toMatch(/^type: material/m);
    expect(CHEST_LIMITS.pelts).toBe(10);
  });

  it('two valid names of one account', () => {
    const { player, secondName } = freshChestPlayer(() => 0);
    expect([player.characterName, secondName]).toEqual(['Truhlaaaaaaaaa', 'Druhaaaaaaaaa']);
    expect(player.email).toMatch(/@ronnage\.test$/);
  });
});

describe('chest scenario helpers', () => {
  const item = { slot: 'chest:0', instanceId: 'a', itemId: 'item.x', qty: 2 };

  it('a chest changes only by the next revision', () => {
    const side = { slots: 48, revision: 1, currency: 5, items: [item] };
    const delta = { chest: 'own' as const, upserted: [], removed: ['chest:0'], mine: true };
    expect(applyChestDelta(side, { ...delta, revision: 2 })).toEqual({
      slots: 48,
      revision: 2,
      currency: 5,
      items: [],
    });
    expect(applyChestDelta(side, { ...delta, revision: 3 })).toBe('chest_delta r3 after r1');
  });

  it('the ledger: reasons, foreign sources and sums of every transaction', () => {
    const row = (over: object) => ({
      reason: 'chest_put',
      txId: 't1',
      itemId: 'item.x',
      qtyDelta: -2,
      currencyDelta: null,
      sourceRef: 'npc.a',
      ...over,
    });
    const good = [row({}), row({ qtyDelta: 2 }), row({ reason: 'loot', qtyDelta: 9 })];
    expect(chestLedger(JSON.stringify(good), 'npc.a')).toEqual({
      reasons: ['chest_put'],
      foreign: 0,
      unbalanced: [],
    });
    const bad = [row({}), row({ qtyDelta: 1, sourceRef: 'npc.b' })];
    expect(chestLedger(JSON.stringify(bad), 'npc.a')).toMatchObject({
      foreign: 1,
      unbalanced: ['t1 item.x'],
    });
  });
});
