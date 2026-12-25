import type { ContentBundle, NpcRoute, QuestsContent } from '@ronnage/content-schema';
import type { QuestLogMessage } from '@ronnage/protocol';
import { contractsOfDay } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import {
  addQuestCounters,
  emptyQuestCounters,
  isQuestBot,
  QUEST_TIMING,
  QuestController,
  questProblems,
  questWorldOf,
} from './quests';

const ZONE = 'zone.test_market';
const GIVER = 'npc.test_giver';
const TAKER = 'npc.test_taker';
const DAY = '2026-12-23';
const rewards = { xp: 1, sp: 0, currency: 1 };
const quests: QuestsContent = {
  rules: {
    max_active: 20,
    credit_min_share: 0.1,
    credit_radius_m: 60,
    use_radius_m: 3,
    use_s: 2,
    trivial_levels: 5,
    soon_levels: 2,
    turn_in_wait_s: 3,
    daily: { timezone: 'Europe/Prague', reset_at: '04:00', max_per_day: 5 },
  },
  chapters: [],
  quests: [
    {
      id: 'quest.pelts',
      category: 'side',
      min_level: 1,
      giver: GIVER,
      turn_in: TAKER,
      stages: [{ objectives: [{ id: 'a', kind: 'deliver', item: 'item.pelt', count: 2 }] }],
      rewards: { ...rewards, choice: ['item.cap', 'item.mace'] },
    },
    {
      id: 'quest.later',
      category: 'side',
      min_level: 9,
      giver: GIVER,
      stages: [{ objectives: [{ id: 'a', kind: 'talk', npc: TAKER }] }],
      rewards,
    },
  ],
  boards: [
    {
      id: 'board',
      npc: TAKER,
      per_day: 1,
      max_level: 9,
      contracts: [
        {
          id: 'contract.cull',
          min_level: 1,
          objective: { id: 'a', kind: 'kill', mobs: ['mob.wolf'], count: 1 },
          rewards,
        },
      ],
    },
  ],
  objects: [],
};
/** Only what `questWorldOf` reads. */
const content = {
  quests,
  items: { 'item.cap': {}, 'item.mace': {}, 'item.pelt': {} },
  zones: {
    [ZONE]: {
      id: ZONE,
      npcs: [
        { npc: 'npc.passer_by', x: 50, z: 50 },
        { npc: GIVER, x: 58, z: 50 },
        { npc: TAKER, x: 60, z: 60 },
      ],
    },
  },
  balance: { npc: { approach_max_m: 40 } },
} as unknown as ContentBundle;
const world = questWorldOf(content)!;
const own = { x: 50, z: 50, moving: false, level: 1, classId: 'class.warden' };

const LOG: QuestLogMessage = {
  available: true,
  day: DAY,
  resetInS: 100,
  acceptedToday: 0,
  active: [],
  done: [],
  doneToday: [],
};

function bot(log: Partial<QuestLogMessage> = {}, pelts = 0) {
  const quester = new QuestController(
    world,
    () => 0,
    0,
    (x, z) => ({ x, z }),
  );
  quester.onInventory({
    revision: 1,
    bagSlots: 20,
    currency: 0,
    items: pelts ? [{ slot: 'bag:0', instanceId: 'p', itemId: 'item.pelt', qty: pelts }] : [],
  });
  quester.onLog({ ...LOG, ...log });
  return quester;
}
const tick = (quester: QuestController, nowMs: number) => quester.tick(nowMs, ZONE, own, true);

describe('QuestController', () => {
  it('walks to the nearest giver and takes what is available, one message at a time', () => {
    const quester = bot();
    expect(tick(quester, 0)).toEqual({ type: 'npc_interact', payload: { npcId: GIVER } });
    quester.onDialogue();
    expect(tick(quester, 250)).toEqual({
      type: 'quest_accept',
      payload: { npcId: GIVER, questId: 'quest.pelts' },
    });
    expect(tick(quester, 500)).toBeNull();
    const entry = { questId: 'quest.pelts', period: '', stage: 0, counts: {} };
    quester.onUpdate({ change: 'accepted', questId: 'quest.pelts', entry });
    // Nothing else for level 1 here.
    expect(tick(quester, 750)).toEqual({ type: 'npc_close', payload: {} });
    expect(quester.busy).toBe(false);
    expect(quester.counters).toMatchObject({ trips: 1, accepted: 1, unanswered: 0 });
    // The next visit: the goods are not there, but the board of the taker has a contract.
    const next = 750 + QUEST_TIMING.intervalMs;
    expect(tick(quester, next)).toMatchObject({ payload: { npcId: TAKER } });
    quester.onDialogue();
    expect(contractsOfDay(quests.boards[0]!, DAY).map((c) => c.id)).toEqual(['contract.cull']);
    expect(tick(quester, next + 250)).toMatchObject({
      type: 'quest_accept',
      payload: { questId: 'contract.cull' },
    });
  });

  it('hands in first where something is ready, with a picked reward', () => {
    const entry = { questId: 'quest.pelts', period: '', stage: 0, counts: {} };
    const quester = bot({ active: [entry] }, 2);
    expect(tick(quester, 0)).toMatchObject({ payload: { npcId: TAKER } });
    quester.onDialogue();
    expect(tick(quester, 250)).toEqual({
      type: 'quest_turn_in',
      payload: { npcId: TAKER, questId: 'quest.pelts', choice: 'item.cap' },
    });
    // The conversation may end meanwhile (a hit): the answer still counts.
    quester.onClosed(300);
    quester.onCompleted({
      questId: 'quest.pelts',
      period: '',
      ...rewards,
      items: [],
      next: null,
    });
    expect(quester.counters).toMatchObject({ completed: 1, unanswered: 0 });
  });

  it('drops the oldest quest when the log is long, waits for a closed log and for an answer', () => {
    const active = Array.from({ length: 6 }, (_, n) => ({
      questId: `quest.old_${n}`,
      period: '',
      stage: 0,
      counts: {},
    }));
    const closed = bot({ available: false, active });
    expect(tick(closed, 0)).toBeNull();
    closed.onLog({ ...LOG, active });
    expect(tick(closed, 1)).toMatchObject({ type: 'npc_interact' });
    closed.onDialogue();
    expect(tick(closed, 2)).toEqual({
      type: 'quest_abandon',
      payload: { questId: 'quest.old_0' },
    });
    expect(tick(closed, 3 + QUEST_TIMING.answerTimeoutMs)).toMatchObject({ type: 'npc_close' });
    expect(closed.counters.unanswered).toBe(1);
  });

  it('a refusal ends the visit; it is never due while fighting', () => {
    const quester = bot();
    expect(quester.tick(0, ZONE, own, false)).toBeNull();
    tick(quester, 0);
    quester.onDialogue();
    tick(quester, 250);
    quester.onRejected(300, { questId: 'quest.pelts', reason: 'requires' });
    expect(quester.busy).toBe(false);
    expect(questProblems({ ...quester.counters, accepted: 1 })).toEqual([
      'quests: unexpected refusals (requires 1)',
    ]);
  });
});

it('nobody visits a giver who walks (M6.5)', () => {
  const zone = content.zones[ZONE]!;
  const npcs = zone.npcs.map((npc) =>
    npc.npc === GIVER ? { ...npc, route: {} as NpcRoute } : npc,
  );
  const walking = questWorldOf({ ...content, zones: { [ZONE]: { ...zone, npcs } } })!;
  expect(walking.people[ZONE]?.map(({ npcId }) => npcId)).toEqual([TAKER]);
});

describe('quest counters', () => {
  it('add up, and name what is wrong', () => {
    const sum = emptyQuestCounters();
    addQuestCounters(sum, { ...emptyQuestCounters(), accepted: 2, rejected: { busy: 1 } });
    addQuestCounters(sum, { ...emptyQuestCounters(), accepted: 1, rejected: { busy: 2 } });
    expect(sum).toMatchObject({ accepted: 3, rejected: { busy: 3 } });
    expect(questProblems(sum)).toEqual([]);
    expect(questProblems({ ...sum, unanswered: 1 })).toEqual(['quests: 1 unanswered message(s)']);
    expect(questProblems(emptyQuestCounters())).toEqual(['quests: nobody took a quest']);
  });

  it('no world without quests; the share spreads evenly', () => {
    expect(questWorldOf({ ...content, quests: undefined })).toBeUndefined();
    const picked = Array.from({ length: 100 }, (_, n) => isQuestBot(n, 0.3)).filter(Boolean);
    expect(picked).toHaveLength(30);
  });
});
