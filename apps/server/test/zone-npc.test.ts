/**
 * M6 (docs/milestones/M6.md §8.2, §10): the room adapter of dialogue and shops on a real simulation
 * bus with a fake host: message shapes, i18n keys of every reason, one answer per refused trade, the
 * order of the buy-back list, metric labels that no client can invent, handlers that never throw.
 * The full trades over a real connection are in zone-room-shop.test.ts.
 */
import {
  NPC_REJECT_REASONS,
  parseClientMessage,
  type ServerMessages,
  SHOP_REJECT_REASONS,
} from '@ronnage/protocol';
import {
  createSimulation,
  GAME_MODULES,
  type InventoryMutation,
  NPC_COMMANDS,
  NPC_ERRORS,
  NpcSession,
  SHOP_COMMANDS,
  SHOP_ERRORS,
  type SimEvents,
  type TickReport,
} from '@ronnage/sim';
import { TEST_KEEPER_ID, TEST_SHOP_ID, TEST_TRADER_ID, withTestPeople } from '@ronnage/sim/testing';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { createMetrics } from '../src/metrics';
import { MESSAGE_COMMANDS, toCommands } from '../src/rooms/commands';
import {
  npcRejectedMessage,
  npcRejectReasonOf,
  shopRejectedMessage,
  ZoneNpc,
} from '../src/rooms/zone-npc';
import { TEST_ZONE, testContent } from './fixtures';
import { counterValue } from './support-room';

const CHARACTER = '11111111-2222-4333-8444-555555555555';

function harness() {
  const content = withTestPeople(testContent(), TEST_ZONE.id);
  const sim = createSimulation({ modules: GAME_MODULES, content, seed: 1, tickMs: 100 });
  const metrics = createMetrics();
  const sent: Array<{ entity: number; type: string; message: unknown }> = [];
  const errors: string[] = [];
  const host = { failing: false };
  const log = pino({ level: 'error' }, { write: (line: string) => void errors.push(line) });
  const npc = new ZoneNpc(
    { content, sim, metrics, log },
    {
      sendToEntity<T extends keyof ServerMessages>(entity: number, type: T, m: ServerMessages[T]) {
        if (host.failing) throw new Error('send failed');
        sent.push({ entity, type, message: m });
        return true;
      },
      characterIdOf: () => CHARACTER,
    },
  );
  npc.subscribe();
  const entity = sim.world.createEntity();
  const talk = (session: Partial<NpcSession> = {}) =>
    sim.world.add(entity, NpcSession, {
      npcId: TEST_TRADER_ID,
      node: 'first',
      shop: false,
      firstVisit: true,
      ...session,
    });
  const report = (commands: TickReport['commands']): TickReport => ({
    tick: 1,
    nowMs: 100,
    commands,
    events: [],
  });
  return { sim, metrics, sent, errors, host, npc, entity, talk, report };
}

type Harness = ReturnType<typeof harness>;

function committed(h: Harness, mutation: Partial<InventoryMutation>, applied = true) {
  const event: SimEvents['inventory.committed'] = {
    entity: h.entity,
    mutation: {
      mutationId: 3,
      entity: h.entity,
      characterId: CHARACTER,
      reason: 'shop_buy',
      expectedRevision: 1,
      ops: [],
      ...mutation,
    },
    revision: 2,
    currency: 0,
    changed: [],
    applied,
  };
  h.sim.bus.emit('inventory.committed', event);
}

describe('M6 client messages → sim commands', () => {
  it('maps the six messages 1:1 with their payloads unchanged', () => {
    const instanceId = '6f1c2a4e-3b5d-4c7e-9f10-2a3b4c5d6e7f';
    const npcId = TEST_TRADER_ID;
    const cases: Array<[keyof typeof MESSAGE_COMMANDS, Record<string, unknown>, string]> = [
      ['npc_interact', { npcId, seq: 4 }, NPC_COMMANDS.interact],
      ['npc_interact', { npcId }, NPC_COMMANDS.interact],
      ['npc_choose', { npcId, node: 'first', option: 'shop' }, NPC_COMMANDS.choose],
      ['npc_close', {}, NPC_COMMANDS.close],
      ['shop_buy', { npcId, itemId: 'item.trade_cap', qty: 1, total: 29 }, SHOP_COMMANDS.buy],
      ['shop_sell', { npcId, lines: [{ instanceId, qty: 2 }], total: 12 }, SHOP_COMMANDS.sell],
      ['shop_buyback', { npcId, entryId: '12-0' }, SHOP_COMMANDS.buyback],
    ];
    for (const [type, payload, command] of cases) {
      const parsed = parseClientMessage(type, payload);
      if (!parsed.ok) throw new Error(`invalid test message ${type}`);
      expect(toCommands(parsed, 7)).toEqual([{ type: command, actor: 7, payload }]);
    }
    // The trusted room command is not reachable from the wire.
    expect(Object.values(MESSAGE_COMMANDS)).not.toContain(NPC_COMMANDS.cancel);
  });
});

describe('npc_rejected and shop_rejected', () => {
  it('maps every sim reason 1:1, forbidden and unknown codes → invalid', () => {
    for (const code of Object.values(NPC_ERRORS)) {
      expect(npcRejectReasonOf(code)).toBe(code === 'forbidden' ? 'invalid' : code);
    }
    for (const code of ['not_implemented', 'toString', '__proto__']) {
      expect(npcRejectReasonOf(code)).toBe('invalid');
    }
    expect(npcRejectedMessage(TEST_TRADER_ID, 'sitting', 0)).toEqual({
      npcId: TEST_TRADER_ID,
      reason: 'sitting',
      i18nKey: NPC_REJECT_REASONS.sitting.i18nKey,
      seq: 0,
    });
    expect(npcRejectedMessage(TEST_TRADER_ID, 'too_far')).not.toHaveProperty('seq');
  });

  it('carries missing only with not_enough_gold', () => {
    for (const reason of Object.values(SHOP_ERRORS)) {
      const message = shopRejectedMessage({ action: 'buy', reason, missing: 7 });
      expect(message).toEqual({
        action: 'buy',
        reason,
        i18nKey: SHOP_REJECT_REASONS[reason].i18nKey,
        ...(reason === 'not_enough_gold' ? { params: { missing: 7 } } : {}),
      });
    }
  });
});

describe('ZoneNpc', () => {
  it('sends the current node with its visible options, without conditions or targets', () => {
    const h = harness();
    h.talk();
    h.sim.bus.emit('npc.dialogue', {
      entity: h.entity,
      npcId: TEST_TRADER_ID,
      node: 'first',
      first: true,
    });
    expect(h.sent).toEqual([
      {
        entity: h.entity,
        type: 'npc_dialogue',
        message: {
          npcId: TEST_TRADER_ID,
          node: 'first',
          textKey: 'npc_text.test.first',
          // `secret` needs level 5.
          options: [
            { id: 'shop', kind: 'shop', textKey: 'npc_text.test.shop' },
            { id: 'news', kind: 'goto', textKey: 'npc_text.test.q_news' },
            { id: 'bye', kind: 'end', textKey: 'npc_text.test.bye' },
          ],
        },
      },
    ]);
  });

  it('counts a conversation once per npc.talked, ids outside the content as unknown', async () => {
    const h = harness();
    h.sim.bus.emit('npc.talked', { entity: h.entity, npcId: TEST_KEEPER_ID });
    h.sim.bus.emit('npc.talked', { entity: h.entity, npcId: 'npc.made_up' });
    const { dialogues } = h.metrics.npc;
    expect(await counterValue(dialogues, { npc: TEST_KEEPER_ID })).toBe(1);
    expect(await counterValue(dialogues, { npc: 'unknown' })).toBe(1);
    expect(await counterValue(dialogues)).toBe(2);
  });

  it('opens the shop with prices, and again after price_changed', async () => {
    const h = harness();
    h.talk({ shop: true });
    h.sim.bus.emit('npc.shop_opened', {
      entity: h.entity,
      npcId: TEST_TRADER_ID,
      shopId: TEST_SHOP_ID,
    });
    const open = {
      npcId: TEST_TRADER_ID,
      shopId: TEST_SHOP_ID,
      nameKey: `${TEST_SHOP_ID}.name`,
      offers: [
        { itemId: 'item.trade_draught', price: 46 },
        { itemId: 'item.trade_mace', price: 552 },
        { itemId: 'item.trade_cap', price: 29 },
      ],
      buyback: [],
    };
    expect(h.sent.map((m) => [m.type, m.message])).toEqual([['shop_open', open]]);
    h.sent.length = 0;
    const trade = { entity: h.entity, action: 'buy', npcId: TEST_TRADER_ID } as const;
    h.sim.bus.emit('shop.rejected', { ...trade, reason: 'price_changed' });
    expect(h.sent.map((m) => m.type)).toEqual(['shop_rejected', 'shop_open']);
    h.sent.length = 0;
    h.sim.bus.emit('shop.rejected', { ...trade, reason: 'not_enough_gold', missing: 17 });
    expect(h.sent.map((m) => m.message)).toEqual([
      {
        action: 'buy',
        reason: 'not_enough_gold',
        i18nKey: 'error.shop.not_enough_gold',
        params: { missing: 17 },
      },
    ]);
    const { trades } = h.metrics.npc;
    expect(
      await counterValue(trades, { shop: TEST_SHOP_ID, action: 'buy', result: 'price_changed' }),
    ).toBe(1);
  });

  it('labels a refused trade with an invented or shopless NPC as unknown', async () => {
    const h = harness();
    for (const npcId of ['npc.made_up', 'npc.constructor', TEST_KEEPER_ID]) {
      h.sim.bus.emit('shop.rejected', {
        entity: h.entity,
        action: 'sell',
        npcId,
        reason: 'no_session',
      });
    }
    const { trades } = h.metrics.npc;
    expect(await counterValue(trades, { shop: 'unknown', result: 'no_session' })).toBe(3);
    expect(await counterValue(trades)).toBe(3);
  });

  it('answers refused npc commands of the tick report, but never refused shop commands', () => {
    const h = harness();
    const { entity } = h;
    h.npc.handleTickReport(
      h.report([
        {
          command: {
            type: NPC_COMMANDS.interact,
            actor: entity,
            payload: { npcId: TEST_TRADER_ID, seq: 9 },
          },
          result: { ok: false, reason: 'too_far' },
        },
        {
          command: {
            type: NPC_COMMANDS.choose,
            actor: entity,
            payload: { npcId: TEST_TRADER_ID, node: 'first', option: 'x' },
          },
          result: { ok: false, reason: 'invalid' },
        },
        {
          command: { type: SHOP_COMMANDS.buy, actor: entity, payload: { npcId: TEST_TRADER_ID } },
          result: { ok: false, reason: 'busy' },
        },
        {
          command: { type: NPC_COMMANDS.cancel, actor: null, payload: { entity } },
          result: { ok: false, reason: 'invalid' },
        },
        {
          command: { type: NPC_COMMANDS.interact, actor: entity, payload: {} },
          result: { ok: true },
        },
      ]),
    );
    expect(h.sent.map((m) => m.message)).toEqual([
      { npcId: TEST_TRADER_ID, reason: 'too_far', i18nKey: 'error.npc.too_far', seq: 9 },
      { npcId: TEST_TRADER_ID, reason: 'invalid', i18nKey: 'error.invalid_message' },
    ]);
  });

  it('forwards closed conversations and failed approaches', () => {
    const h = harness();
    const base = { entity: h.entity, npcId: TEST_TRADER_ID };
    h.sim.bus.emit('npc.closed', { ...base, reason: 'attacked' });
    h.sim.bus.emit('npc.approach_failed', { ...base, reason: 'unreachable', seq: 5 });
    expect(h.sent).toEqual([
      {
        entity: h.entity,
        type: 'npc_closed',
        message: { npcId: TEST_TRADER_ID, reason: 'attacked' },
      },
      {
        entity: h.entity,
        type: 'npc_rejected',
        message: {
          npcId: TEST_TRADER_ID,
          reason: 'unreachable',
          i18nKey: 'error.npc.unreachable',
          seq: 5,
        },
      },
    ]);
  });

  it('sends the buy-back list once, after the step, only while the trade is open', () => {
    const h = harness();
    h.talk({ shop: true });
    const change = () =>
      h.sim.bus.emit('shop.buyback_changed', { characterId: CHARACTER, entity: h.entity });
    change();
    change();
    h.sim.bus.emit('shop.buyback_changed', { characterId: CHARACTER, entity: null });
    expect(h.sent).toEqual([]);
    h.npc.handleTickReport(h.report([]));
    expect(h.sent).toEqual([
      {
        entity: h.entity,
        type: 'shop_buyback_list',
        message: { npcId: TEST_TRADER_ID, entries: [] },
      },
    ]);
    h.sent.length = 0;
    h.npc.handleTickReport(h.report([]));
    // The conversation goes on, but the shop is not open any more.
    h.talk({ shop: false });
    change();
    h.npc.handleTickReport(h.report([]));
    // Gone in the same step.
    change();
    h.sim.world.destroyEntity(h.entity);
    h.npc.handleTickReport(h.report([]));
    expect(h.sent).toEqual([]);
  });

  it('counts committed trades and pieces, also when the character already left', async () => {
    const h = harness();
    committed(h, {
      shop: { kind: 'buy', shopId: TEST_SHOP_ID },
      gained: [{ itemId: 'item.trade_draught', qty: 5 }],
    });
    committed(
      h,
      {
        reason: 'shop_sell',
        shop: {
          kind: 'sell',
          shopId: TEST_SHOP_ID,
          lines: [
            { itemId: 'item.trade_pelt', qty: 30, price: 180 },
            { itemId: 'item.trade_mace', qty: 1, price: 96 },
          ],
        },
      },
      false,
    );
    committed(h, { reason: 'loot', gained: [{ itemId: 'item.trade_pelt', qty: 2 }] });
    const { trades, items } = h.metrics.npc;
    expect(await counterValue(trades, { shop: TEST_SHOP_ID, action: 'buy', result: 'ok' })).toBe(1);
    expect(await counterValue(trades, { action: 'sell', result: 'ok' })).toBe(1);
    expect(await counterValue(trades)).toBe(2);
    expect(await counterValue(items, { action: 'buy', type: 'consumable' })).toBe(5);
    expect(await counterValue(items, { action: 'sell', type: 'material' })).toBe(30);
    expect(await counterValue(items, { action: 'sell', type: 'weapon' })).toBe(1);
    expect(await counterValue(items)).toBe(36);
    // Nothing is sent for a commit here: the delta belongs to ZoneInventory.
    expect(h.sent).toEqual([]);
  });

  it('cancel queues the trusted command; no entity = nothing', () => {
    const h = harness();
    h.npc.cancel(null);
    h.npc.cancel(h.entity);
    expect(h.sim.step().commands.map(({ command }) => command)).toEqual([
      { type: NPC_COMMANDS.cancel, actor: null, payload: { entity: h.entity } },
    ]);
  });

  it('a failing send never throws into the tick', () => {
    const h = harness();
    h.host.failing = true;
    h.sim.bus.emit('npc.closed', { entity: h.entity, npcId: TEST_TRADER_ID, reason: 'left' });
    expect(h.errors).toHaveLength(1);
    expect(h.errors[0]).toContain('npc event handler failed');
  });
});
