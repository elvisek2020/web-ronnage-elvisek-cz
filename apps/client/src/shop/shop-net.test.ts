import type { InventoryDeltaMessage } from '@ronnage/protocol';
import { beforeEach, describe, expect, it } from 'vitest';
import { InventoryNet } from '../inventory/inventory-net';
import { MutationBudget } from '../inventory/mutation-budget';
import { bagOf, uid } from './shop-fixture';
import { SHOP_SEND_GAP_MS, SHOP_TIMEOUT_MS, ShopNet, type ShopOutcome } from './shop-net';

const NPC = 'npc.smith_radim';
const NEW = '11111111-1111-4111-8111-111111111111';

function setup() {
  let now = 0;
  const sent: [string, unknown][] = [];
  const outcomes: ShopOutcome[] = [];
  let timer: { run: () => void; at: number } | null = null;
  const model = bagOf([['pelt', 9]]);
  const send = (type: string, payload: unknown) => {
    sent.push([type, payload]);
    return true;
  };
  const budget = new MutationBudget();
  const inventory = new InventoryNet({
    send,
    model,
    budget,
    now: () => now,
    movement: { next: () => null, commit: () => undefined },
  });
  const net = new ShopNet({
    send,
    model,
    inventory,
    budget,
    settled: (outcome) => outcomes.push(outcome),
    now: () => now,
    setTimer: (run, ms) => (timer = { run, at: now + ms }),
    clearTimer: () => (timer = null),
  });
  const advance = (ms: number) => {
    now += ms;
    while (timer && timer.at <= now) {
      const { run } = timer;
      timer = null;
      run();
    }
  };
  const delta = (over: Partial<InventoryDeltaMessage>): InventoryDeltaMessage => ({
    revision: (model.revision ?? 0) + 1,
    reason: 'shop_buy',
    upserted: [],
    removed: [],
    ...over,
  });
  const commit = (over: Partial<InventoryDeltaMessage>) => {
    const message = delta(over);
    model.applyDelta(message);
    net.onDelta(message);
  };
  return { net, sent, outcomes, advance, commit, model };
}

const buy = (equip = false) =>
  ({ kind: 'buy', itemId: 'item.jerkin', qty: 1, total: 160, equip }) as const;
const jerkin = { slot: 'bag:1', instanceId: NEW, itemId: 'item.jerkin', qty: 1 };

describe('ShopNet', () => {
  let s: ReturnType<typeof setup>;
  beforeEach(() => {
    s = setup();
  });

  it('sends one request and ignores a second one until the answer', () => {
    expect(s.net.start(NPC, buy())).toBe(true);
    expect(s.net.start(NPC, buy())).toBe(false);
    expect(s.sent).toEqual([
      ['shop_buy', { npcId: NPC, itemId: 'item.jerkin', qty: 1, total: 160 }],
    ]);
    s.commit({ upserted: [jerkin], currency: 226 });
    expect(s.outcomes).toEqual([{ kind: 'done', request: buy(), added: [NEW] }]);
    expect(s.net.busy).toBe(false);
  });

  it('waits through the delta of an automatic pickup', () => {
    s.net.start(NPC, buy());
    s.commit({ reason: 'loot', upserted: [{ ...jerkin, slot: 'bag:4', instanceId: uid(77) }] });
    expect(s.net.busy).toBe(true);
    s.commit({ upserted: [jerkin] });
    expect(s.outcomes).toMatchObject([{ kind: 'done', added: [NEW] }]);
  });

  it('„Koupit a nasadit“ equips the new instance after the purchase is committed', () => {
    s.net.start(NPC, buy(true));
    expect(s.sent).toHaveLength(1);
    s.commit({ upserted: [jerkin] });
    expect(s.outcomes).toMatchObject([{ kind: 'done', request: { kind: 'buy' } }]);
    expect(s.net.request).toEqual({ kind: 'equip', instanceId: NEW });
    s.advance(SHOP_SEND_GAP_MS);
    expect(s.sent[1]).toEqual(['item_equip', { instanceId: NEW }]);
    const refusal = { i18nKey: 'error.inventory.level_too_low', params: { level: 6 } };
    expect(s.net.onInventoryRejected({ action: 'use', reason: 'cooldown', ...refusal })).toBe(
      false,
    );
    expect(
      s.net.onInventoryRejected({ action: 'equip', reason: 'level_too_low', ...refusal }),
    ).toBe(true);
    expect(s.outcomes[1]).toMatchObject({ kind: 'refused', ...refusal });
  });

  it('reports a refusal of its own action only', () => {
    s.net.start(NPC, buy());
    s.net.onShopRejected({ action: 'sell', reason: 'busy', i18nKey: 'x' });
    expect(s.net.busy).toBe(true);
    s.net.onShopRejected({
      action: 'buy',
      reason: 'not_enough_gold',
      i18nKey: 'error.shop.not_enough_gold',
      params: { missing: 40 },
    });
    expect(s.outcomes).toEqual([
      {
        kind: 'refused',
        request: buy(),
        i18nKey: 'error.shop.not_enough_gold',
        params: { missing: 40 },
      },
    ]);
  });

  it('gives the controls back without an answer; the late delta ends nothing', () => {
    s.net.start(NPC, buy());
    s.advance(SHOP_TIMEOUT_MS - 1);
    expect(s.net.busy).toBe(true);
    s.advance(1);
    expect(s.outcomes).toMatchObject([{ kind: 'refused', i18nKey: 'ui.shop.no_answer' }]);
    s.commit({ upserted: [jerkin] });
    expect(s.outcomes).toHaveLength(1);
  });

  it('keeps the rates of the server: a gap between trades, the shared budget after a burst', () => {
    const line = { instanceId: uid(1), qty: 1 };
    const sale = () => s.net.start(NPC, { kind: 'sell', lines: [line], total: 6 });
    sale();
    s.commit({ reason: 'shop_sell' });
    sale();
    expect(s.net.busy).toBe(true);
    expect(s.sent).toHaveLength(1);
    s.advance(SHOP_SEND_GAP_MS);
    expect(s.sent).toHaveLength(2);
    s.commit({ reason: 'shop_sell' });
    for (let count = 3; count <= 20; count += 1) {
      sale();
      s.advance(SHOP_SEND_GAP_MS);
      if (s.sent.length < count) s.advance(1000);
      expect(s.sent).toHaveLength(count);
      s.commit({ reason: 'shop_sell' });
    }
  });

  it('forgets the request when the conversation ends', () => {
    s.net.start(NPC, { kind: 'buyback', entryId: '5-0' });
    s.net.reset();
    s.commit({ reason: 'shop_buyback' });
    s.advance(SHOP_TIMEOUT_MS);
    expect(s.outcomes).toEqual([]);
  });
});
