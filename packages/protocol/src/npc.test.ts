import { describe, expect, it } from 'vitest';
import {
  CLIENT_MESSAGE_RATE_LIMITS,
  INVENTORY_MUTATION_RATE_LIMIT,
  INVENTORY_REASONS,
  NPC_LIMITS,
  NPC_REJECT_REASONS,
  parseClientMessage,
  PROTOCOL_LIMITS,
  SHOP_REJECT_REASONS,
  STATE_POSITION_MAX_M,
} from './index';

const NPC = 'npc.herbalist_vesna';
const uuid = (n: number) => `0b8e2c4a-6f1d-4c1e-9a7b-${String(n).padStart(12, '0')}`;
const line = (n: number, qty = 1) => ({ instanceId: uuid(n), qty });

/** Default `maxPayload` of the Colyseus WebSocket transport: a larger message closes the socket. */
const TRANSPORT_MAX_PAYLOAD_BYTES = 4096;

describe('NPC messages (M6, v11)', () => {
  it.each([
    ['npc_interact', { npcId: 7 }],
    ['npc_interact', { npcId: 'mob.wolf' }],
    ['npc_interact', { npcId: 'npc.Vesna' }],
    ['npc_interact', { npcId: `npc.${'a'.repeat(NPC_LIMITS.maxIdLength)}` }],
    ['npc_interact', { npcId: NPC, seq: -1 }],
    ['npc_interact', { npcId: NPC, x: 1 }],
    ['npc_choose', { npcId: NPC, node: 'first' }],
    ['npc_choose', { npcId: NPC, node: 'First', option: 'shop' }],
    ['npc_choose', { npcId: NPC, node: 'first', option: '' }],
    ['npc_close', { npcId: NPC }],
    ['shop_buy', { npcId: NPC, itemId: 'item.road_bread', qty: 0, total: 22 }],
    ['shop_buy', { npcId: NPC, itemId: 'item.road_bread', qty: 100, total: 2200 }],
    ['shop_buy', { npcId: NPC, itemId: 'item.road_bread', qty: 1 }],
    ['shop_buy', { npcId: NPC, itemId: 'item.road_bread', qty: 1, total: 0 }],
    ['shop_buy', { npcId: NPC, itemId: 'item.road_bread', qty: 1, total: 22.5 }],
    ['shop_buy', { npcId: NPC, itemId: 'item.road_bread', qty: 1, total: 2 ** 53 }],
    ['shop_sell', { npcId: NPC, lines: [], total: 1 }],
    ['shop_sell', { npcId: NPC, lines: [line(1), line(1)], total: 2 }],
    ['shop_sell', { npcId: NPC, lines: [line(1, 0)], total: 2 }],
    ['shop_sell', { npcId: NPC, lines: [line(1, PROTOCOL_LIMITS.maxQty + 1)], total: 2 }],
    ['shop_buyback', { npcId: NPC, entryId: '12' }],
    ['shop_buyback', { npcId: NPC, entryId: '12-0; drop' }],
  ] as const)('rejects invalid %s payload %j', (type, payload) => {
    expect(parseClientMessage(type, payload).ok).toBe(false);
  });

  it('carries at most 40 sale lines, below the payload limit of the transport', () => {
    const lines = Array.from({ length: NPC_LIMITS.maxSellLines }, (_, i) =>
      line(i, PROTOCOL_LIMITS.maxQty),
    );
    const message = { npcId: `npc.${'a'.repeat(60)}`, lines, total: Number.MAX_SAFE_INTEGER };
    expect(parseClientMessage('shop_sell', message).ok).toBe(true);
    // Pure ASCII, and JSON is longer than the msgpack frame the SDK sends.
    expect(JSON.stringify(message).length).toBeLessThan(TRANSPORT_MAX_PAYLOAD_BYTES);
    const tooMany = { ...message, lines: [...lines, line(999)] };
    expect(parseClientMessage('shop_sell', tooMany).ok).toBe(false);
  });

  it('shares the inventory budget with the three trades and has its own limits', () => {
    for (const type of ['shop_buy', 'shop_sell', 'shop_buyback'] as const) {
      expect(INVENTORY_MUTATION_RATE_LIMIT.types).toContain(type);
    }
    expect(CLIENT_MESSAGE_RATE_LIMITS).toMatchObject({
      npc_interact: 3,
      npc_choose: 4,
      npc_close: 2,
      shop_buy: 4,
      shop_sell: 3,
      shop_buyback: 3,
    });
  });

  it('maps every refusal to an error i18n key and knows the reasons of M6 and M6.1', () => {
    for (const { i18nKey } of [
      ...Object.values(NPC_REJECT_REASONS),
      ...Object.values(SHOP_REJECT_REASONS),
    ]) {
      expect(i18nKey).toMatch(/^error\.[a-z_.]+$/);
    }
    expect(INVENTORY_REASONS).toEqual(
      expect.arrayContaining(['shop_buy', 'shop_sell', 'shop_buyback', 'quest_reward']),
    );
  });
});

describe('position range (v11)', () => {
  it('keeps a 16-bit round trip up to 2047.9 m within 1.6 cm', () => {
    const steps = 2 ** 16 - 1;
    expect(STATE_POSITION_MAX_M).toBe(2048);
    for (const value of [0, 0.01, 52, 128.004, 1023.99, 1024.5, 1500.123, 2047.9]) {
      const wire = Math.round((value / STATE_POSITION_MAX_M) * steps);
      const back = (wire / steps) * STATE_POSITION_MAX_M;
      expect(Math.abs(back - value)).toBeLessThanOrEqual(0.016);
    }
  });
});
