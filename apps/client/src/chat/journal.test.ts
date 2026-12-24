import { describe, expect, it } from 'vitest';
import { TEST_ITEM_CATALOG } from '../inventory/item-catalog';
import {
  eventSystemParams,
  isEventSystemKey,
  journalOfDeath,
  journalOfEventReward,
  journalOfEventSystem,
  journalOfInventoryDelta,
  journalOfLevelUp,
  journalOfXpGain,
  RespawnTracker,
} from './journal';

const t = (key: string) => `T(${key})`;

describe('Deník entries', () => {
  it('writes XP, XP with SP, and nothing for an empty kill', () => {
    expect(journalOfXpGain({ xp: 42, sp: 0, source: 3 })).toEqual({
      i18nKey: 'ui.chat.journal_xp',
      params: { xp: 42 },
    });
    expect(journalOfXpGain({ xp: 42, sp: 2, source: null })).toEqual({
      i18nKey: 'ui.chat.journal_xp_sp',
      params: { xp: 42, sp: 2 },
    });
    expect(journalOfXpGain({ xp: 0, sp: 0, source: 3 })).toBeNull();
  });

  it('writes a level-up', () => {
    expect(journalOfLevelUp({ level: 5 })).toEqual({
      i18nKey: 'ui.chat.journal_level_up',
      params: { level: 5 },
    });
  });

  it('names the killer: translated mob, player name, or unknown', () => {
    expect(journalOfDeath({ killerId: 9, killerNameKey: 'mob.grey_wolf.name' }, t)).toEqual({
      i18nKey: 'ui.chat.journal_died',
      params: { killer: 'T(mob.grey_wolf.name)' },
    });
    expect(journalOfDeath({ killerId: 9, killerName: 'Borek' }, t)).toEqual({
      i18nKey: 'ui.chat.journal_died',
      params: { killer: 'Borek' },
    });
    expect(journalOfDeath({ killerId: null, hazard: 'ember' }, t)).toEqual({
      i18nKey: 'hazard.ember.journal',
    });
    expect(journalOfDeath({ killerId: null }, t)).toEqual({
      i18nKey: 'ui.chat.journal_died_unknown',
    });
  });

  it('writes a respawn only when the own flag goes from dead to alive', () => {
    const tracker = new RespawnTracker();
    expect(tracker.update(false)).toBeNull();
    expect(tracker.update(true)).toBeNull();
    expect(tracker.update(true)).toBeNull();
    expect(tracker.update(false)).toEqual({ i18nKey: 'ui.chat.journal_respawned' });
    expect(tracker.update(false)).toBeNull();
    tracker.update(true);
    tracker.reset();
    expect(tracker.update(false)).toBeNull();
  });
});

describe('journalOfInventoryDelta (M5)', () => {
  const tt = (key: string, params?: Record<string, string | number>) =>
    params ? `${key}${JSON.stringify(params)}` : key;
  const before = new Map([
    ['bag:0', { itemId: 'item.test_draught', qty: 3 }],
    ['bag:1', { itemId: 'item.test_cap', qty: 1 }],
  ]);

  it('writes „Získáno“ lines for gained items and money', () => {
    expect(
      journalOfInventoryDelta(
        {
          revision: 2,
          reason: 'loot',
          upserted: [],
          removed: [],
          gained: [
            { itemId: 'item.test_club', qty: 1 },
            { itemId: 'item.test_draught', qty: 2 },
            { itemId: 'currency.gold', qty: 7 },
            { itemId: 'item.unknown', qty: 1 },
          ],
        },
        before,
        TEST_ITEM_CATALOG,
        tt,
      ),
    ).toEqual([
      { i18nKey: 'ui.loot.journal_item', params: { item: 'item.test_club.name' } },
      { i18nKey: 'ui.loot.journal_item_qty', params: { item: 'item.test_draught.name', qty: 2 } },
      {
        i18nKey: 'ui.loot.journal_currency',
        params: { amount: 'currency.gold.amount{"count":7}' },
      },
      { i18nKey: 'ui.loot.journal_item', params: { item: 'item.unknown' } },
    ]);
  });

  it('writes „Použito“ / „Zničeno“ for shrunk or emptied places only', () => {
    expect(
      journalOfInventoryDelta(
        {
          revision: 2,
          reason: 'use',
          upserted: [{ slot: 'bag:0', instanceId: 'x', itemId: 'item.test_draught', qty: 2 }],
          removed: [],
        },
        before,
        TEST_ITEM_CATALOG,
        tt,
      ),
    ).toEqual([{ i18nKey: 'ui.loot.journal_used', params: { item: 'item.test_draught.name' } }]);
    expect(
      journalOfInventoryDelta(
        { revision: 2, reason: 'destroy', upserted: [], removed: ['bag:1', 'bag:9'] },
        before,
        TEST_ITEM_CATALOG,
        tt,
      ),
    ).toEqual([{ i18nKey: 'ui.loot.journal_destroyed', params: { item: 'item.test_cap.name' } }]);
    expect(
      journalOfInventoryDelta(
        { revision: 2, reason: 'move', upserted: [], removed: ['bag:1'] },
        before,
        TEST_ITEM_CATALOG,
        tt,
      ),
    ).toEqual([]);
  });
});

describe('M5.1 event lines', () => {
  const tp = (key: string, params?: Record<string, string | number>) =>
    params ? `T(${key} ${JSON.stringify(params)})` : `T(${key})`;

  it('translates the name param of notice.event.* messages only', () => {
    expect(isEventSystemKey('notice.event.started')).toBe(true);
    expect(isEventSystemKey('system.announce')).toBe(false);
    expect(
      eventSystemParams(
        'notice.event.wave',
        { name: 'event.ashen_raid.name', wave: 2, waves: 3 },
        t,
      ),
    ).toEqual({ name: 'T(event.ashen_raid.name)', wave: 2, waves: 3 });
    // Other keys and non-key values stay untouched.
    expect(eventSystemParams('system.announce', { name: 'event.ashen_raid.name' }, t)).toEqual({
      name: 'event.ashen_raid.name',
    });
    expect(eventSystemParams('notice.event.started', { name: 'Free text!' }, t)).toEqual({
      name: 'Free text!',
    });
    expect(eventSystemParams('notice.event.xp_boost_off', undefined, t)).toBeUndefined();
  });

  it('copies outcomes and xp boost switches to the Deník', () => {
    for (const key of [
      'notice.event.success',
      'notice.event.failure',
      'notice.event.xp_boost_on',
      'notice.event.xp_boost_off',
    ]) {
      expect(journalOfEventSystem(key, { name: 'X' })?.i18nKey).toBe(key);
    }
    expect(journalOfEventSystem('notice.event.xp_boost_off', undefined)).toEqual({
      i18nKey: 'notice.event.xp_boost_off',
    });
    for (const key of ['notice.event.announced', 'notice.event.started', 'notice.event.wave']) {
      expect(journalOfEventSystem(key, { name: 'X' })).toBeNull();
    }
  });

  it('writes the reward with XP, money and items, plus a forfeited line', () => {
    const entries = journalOfEventReward(
      {
        id: 'event.ashen_raid',
        nameKey: 'event.ashen_raid.name',
        xp: 300,
        sp: 30,
        currency: 120,
        items: [
          { itemId: 'item.test_draught', qty: 2 },
          { itemId: 'item.test_cap', qty: 1 },
        ],
        itemsForfeited: true,
      },
      TEST_ITEM_CATALOG,
      tp,
    );
    expect(entries).toEqual([
      {
        i18nKey: 'ui.events.journal_reward',
        params: {
          name: 'T(event.ashen_raid.name)',
          details: [
            'T(ui.events.reward_xp {"xp":300,"sp":30})',
            'T(currency.gold.amount {"count":120})',
            'T(ui.events.reward_item_qty {"item":"T(item.test_draught.name)","qty":2})',
            'T(item.test_cap.name)',
          ].join(', '),
        },
      },
      { i18nKey: 'ui.events.reward_items_forfeited' },
    ]);
    const bare = journalOfEventReward(
      {
        id: 'event.gate_drill',
        nameKey: 'event.gate_drill.name',
        xp: 0,
        sp: 0,
        currency: 0,
        items: [],
      },
      null,
      tp,
    );
    expect(bare).toEqual([
      {
        i18nKey: 'ui.events.journal_reward',
        params: { name: 'T(event.gate_drill.name)', details: '' },
      },
    ]);
  });

  it('writes a forfeited-XP line when the character came back too late', () => {
    const entries = journalOfEventReward(
      {
        id: 'event.gate_drill',
        nameKey: 'event.gate_drill.name',
        xp: 0,
        sp: 0,
        currency: 20,
        items: [],
        xpForfeited: true,
      },
      TEST_ITEM_CATALOG,
      tp,
    );
    expect(entries).toEqual([
      {
        i18nKey: 'ui.events.journal_reward',
        params: {
          name: 'T(event.gate_drill.name)',
          details: 'T(currency.gold.amount {"count":20})',
        },
      },
      { i18nKey: 'ui.events.reward_xp_forfeited' },
    ]);
  });
});
