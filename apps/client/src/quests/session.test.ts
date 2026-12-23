import catalog from 'virtual:ronnage-quests';
import { describe, expect, it } from 'vitest';
import { InventoryModel } from '../inventory/inventory-model';
import { toInventory, toInventoryDelta } from '../net/inventory-messages';
import { toQuestCompleted, toQuestLog, toQuestUpdate } from '../net/quest-messages';
import { testWords } from './quest-fixture';
import { QuestLogStore } from './quest-store';
import { QuestTracking } from './quest-tracking';
import { SESSION } from './session-fixture';

/** Needs `pnpm content:build` (the plugin gives null without a bundle). */
describe.skipIf(!catalog)('a recorded session against the real catalog (M6.1)', () => {
  function replay() {
    const bag = new InventoryModel();
    const store = new QuestLogStore({
      words: testWords(),
      classId: 'class.warden',
      bag,
      tracking: new QuestTracking(null, 'k'),
      level: 1,
    });
    store.setCatalog(catalog);
    const ready: string[] = [];
    const closed: boolean[] = [];
    store.onReady = (id) => ready.push(id);
    for (const [type, data] of SESSION) {
      if (type === 'inventory') bag.applyFull(toInventory(data)!);
      if (type === 'inventory_delta') bag.applyDelta(toInventoryDelta(data)!);
      if (type === 'progress') store.setLevel((data as { level: number }).level);
      if (type === 'quest_log') {
        const log = toQuestLog(data)!;
        store.applyLog(log);
        if (!log.available) closed.push(store.who() === null && store.tracked().length > 0);
      }
      if (type === 'quest_update') store.applyUpdate(toQuestUpdate(data)!);
      if (type === 'quest_completed') store.applyCompleted(toQuestCompleted(data)!);
    }
    return { store, ready, closed };
  }

  it('ends with what the server has', () => {
    const { store } = replay();
    const who = store.who();
    expect([...(who?.done ?? [])]).toEqual([
      'quest.first_steps',
      'quest.honey_meadow',
      'quest.smoke_and_thyme',
      'quest.wolves_beyond_ford',
    ]);
    expect([...(who?.active.keys() ?? [])]).toEqual([
      'contract.market_furs',
      'contract.boar_fields',
    ]);
    expect(who?.acceptedToday).toBe(2);
  });

  it('says every quest ready once, and nothing after a quick return', () => {
    const { ready } = replay();
    expect(ready.filter((id) => id.startsWith('quest.'))).toEqual([
      'quest.first_steps',
      'quest.honey_meadow',
      'quest.smoke_and_thyme',
      'quest.wolves_beyond_ford',
    ]);
  });

  it('kept the tracked quest through both closed logs', () => {
    expect(replay().closed).toEqual([true, true]);
  });

  it('knows every text of an objective without an own one', () => {
    for (const quest of catalog?.quests ?? []) {
      for (const { objectives } of quest.stages) {
        for (const objective of objectives) {
          expect(testWords().objective(quest.id, objective), quest.id).not.toBe('');
        }
      }
    }
  });
});
