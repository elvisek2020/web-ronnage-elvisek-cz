/**
 * R2.4 (docs/milestones/R2.md §27.2): the end of chapter 7 in an order nobody planned, over the real content: a log of R2.3, a quest dropped
 * on the top of Černá Hláska, a full bag, a contract over midnight. Everybody gets down again, and nothing is paid twice or lost.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle } from '@ronnage/content-schema';
import {
  findPlayerEntity,
  GAME_MODULES,
  GM_COMMANDS,
  INVENTORY_COMMANDS,
  inventoryOf,
  NPC_COMMANDS,
  Position,
  PRESENCE_COMMANDS,
  questLogOf,
  QUESTS_COMMANDS,
  type QuestRow,
  type Simulation,
  type TickReport,
  TRAVEL_COMMANDS,
} from '@ronnage/sim';
import { autoCommitInventory, createTestSimulation } from '@ronnage/sim/testing';
import { beforeAll, describe, expect, it } from 'vitest';

const ZONE = 'zone.greenhollow';
const IGNAC = 'npc.hermit_ignac';
const EMBER = 'item.turquoise_ember';
/** One thing, no stack: fills a place of the bag. */
const LUMBER = 'item.beacon_boots';
const BEFORE = [
  'quest.black_watch',
  'quest.ninth_voice',
  'quest.cold_footprints',
  'quest.man_at_the_stone',
  'quest.what_they_burn',
];
const row = (questId: string, period = '', more: Partial<QuestRow> = {}): QuestRow => ({
  questId,
  period,
  stage: 0,
  counts: {},
  points: {},
  ...more,
});

let content: ContentBundle;
beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(JSON.stringify(result.issues.slice(0, 5)));
  content = result.bundle;
}, 900_000);

interface Log {
  active?: QuestRow[];
  done?: string[];
  things?: readonly (readonly [itemId: string, qty: number])[];
}
/** A character of the last level beside Ignác with this log, alone in an empty zone. */
function atIgnac(classId: string, { active = [], done = [], things = [] }: Log) {
  const sim: Simulation = createTestSimulation({ modules: GAME_MODULES, seed: 7, content });
  autoCommitInventory(sim);
  const trusted = (type: string, payload: unknown) => sim.enqueue({ type, actor: null, payload });
  trusted(PRESENCE_COMMANDS.spawn, {
    characterId: 'a',
    name: 'Zkouška',
    classId,
    zoneId: ZONE,
    position: { x: 702, z: 602, heading: 0 },
    progress: { level: 20, xp: 0, sp: 0 },
  });
  const reports: TickReport[] = [sim.step()];
  const entity = findPlayerEntity(sim.world, 'a')!;
  const wait = (seconds: number) => {
    for (let i = 0; i < seconds * 10; i++) reports.push(sim.step());
  };
  trusted(QUESTS_COMMANDS.dayChanged, { day: '2027-01-08' });
  trusted(QUESTS_COMMANDS.restore, { entity, active, done, doneToday: [], unpaid: [] });
  for (const [itemId, qty] of things) {
    trusted(INVENTORY_COMMANDS.grant, { entity, itemId, qty });
    wait(0.2);
  }
  wait(0.5);
  const ask = (type: string, payload: unknown): string => {
    const command = { type, actor: entity, payload };
    sim.enqueue(command);
    const report = sim.step();
    reports.push(report);
    const { result } = report.commands.find((own) => own.command === command)!;
    return result.ok ? 'ok' : result.reason;
  };
  const talk = () => expect(ask(NPC_COMMANDS.interact, { npcId: IGNAC })).toBe('ok');
  return {
    sim,
    entity,
    trusted,
    wait,
    talk,
    log: () => questLogOf(sim.world, entity)!,
    place: () => sim.world.require(entity, Position),
    has: (itemId: string) =>
      Object.values(inventoryOf(sim.world, entity)!.items)
        .filter((item) => item.itemId === itemId)
        .reduce((sum, { qty }) => sum + qty, 0),
    things: () => Object.values(inventoryOf(sim.world, entity)!.items),
    gold: () => inventoryOf(sim.world, entity)!.currency,
    accept: (questId: string) => ask(QUESTS_COMMANDS.accept, { npcId: IGNAC, questId }),
    abandon: (questId: string) => ask(QUESTS_COMMANDS.abandon, { questId }),
    /** The answer of the hand-in itself, once the database has spoken. */
    handIn(questId: string, choice?: string): string {
      const before = reports.length;
      const taken = ask(QUESTS_COMMANDS.turnIn, {
        npcId: IGNAC,
        questId,
        ...(choice && { choice }),
      });
      if (taken !== 'ok') return taken;
      wait(1);
      const events = reports.slice(before).flatMap((report) => report.events);
      const failed = events.find(({ type }) => type === 'quests.turn_in_failed');
      return failed ? (failed.payload as { reason: string }).reason : 'ok';
    },
    portal: (portalId: string) => ask(TRAVEL_COMMANDS.portal, { portalId }),
    move: (x: number, z: number) => {
      trusted(GM_COMMANDS.teleport, { entity, x, z });
      wait(0.2);
    },
  };
}
const CLASSES = [
  ['class.warden', 'item.keeper_armor', 'item.keeper_helm'],
  ['class.rune_mage', 'item.keeper_robe', 'item.keeper_cowl'],
] as const;

describe('the end of chapter 7 out of order', () => {
  it('goes on for whoever finished chapter 7 in R2.3, with the contract that is gone still running', () => {
    const a = atIgnac('class.warden', {
      done: BEFORE,
      active: [row('contract.quiet_the_camps', '2027-01-07', { counts: { a: 5 } })],
    });
    expect([...a.log().active.keys()]).toEqual([]);
    // It takes no place of the five a day either.
    expect(a.log().acceptedToday).toBe(0);
    a.talk();
    expect(a.accept('quest.last_ember')).toBe('requires');
    expect(a.accept('quest.embers_for_boots')).toBe('requires');
    expect(a.accept('quest.three_things')).toBe('ok');
    expect(a.portal('hlaska_up')).not.toBe('ok');
  });

  it('nobody is left on the top: a quest dropped up there shuts the way up, never the way down', () => {
    const a = atIgnac('class.warden', {
      done: [...BEFORE, 'quest.three_things'],
      active: [row('contract.kept_flame', '2027-01-08')],
    });
    a.move(706, 601);
    // The contract alone opens nothing.
    expect(a.portal('hlaska_up')).toBe('locked');
    a.move(702, 602);
    a.talk();
    expect(a.accept('quest.last_ember')).toBe('ok');
    a.move(706, 601);
    expect(a.portal('hlaska_up')).toBe('ok');
    a.wait(4);
    expect(a.place()).toMatchObject({ x: 746, z: 613 });
    expect(a.log().active.get('quest.last_ember')?.stage).toBe(1);
    expect(a.abandon('quest.last_ember')).toBe('ok');
    a.move(746, 617);
    expect(a.portal('hlaska_down')).toBe('ok');
    a.wait(4);
    expect(a.place()).toMatchObject({ x: 703, z: 600 });
    a.move(706, 601);
    expect(a.portal('hlaska_up')).toBe('locked');
  });

  it.each(CLASSES)('%s with a full bag loses nothing and is paid once', (classId, big) => {
    const ready = row('quest.last_ember', '', { stage: 2, counts: { a: 1, b: 1, c: 1 } });
    const a = atIgnac(classId, { done: [...BEFORE, 'quest.three_things'], active: [ready] });
    const { slots } = content.balance.inventory;
    for (let i = 0; i < slots; i++) {
      a.trusted(INVENTORY_COMMANDS.grant, { entity: a.entity, itemId: LUMBER, qty: 1 });
      a.wait(0.2);
    }
    expect(a.things()).toHaveLength(slots);
    const gold = a.gold();
    a.talk();
    expect(a.handIn('quest.last_ember')).toBe('bag_full');
    expect([a.gold(), a.has(big), a.log().active.has('quest.last_ember')]).toEqual([gold, 0, true]);
    const other = big === 'item.keeper_armor' ? 'item.keeper_robe' : 'item.keeper_armor';
    expect(a.handIn('quest.last_ember', other)).toBe('choice_invalid');
    const { instanceId } = a.things()[0]!;
    a.sim.enqueue({ type: INVENTORY_COMMANDS.destroy, actor: a.entity, payload: { instanceId } });
    a.wait(0.5);
    a.talk();
    expect(a.handIn('quest.last_ember')).toBe('ok');
    expect([a.gold(), a.has(big)]).toEqual([gold + 370, 1]);
    a.talk();
    expect(a.handIn('quest.last_ember')).toBe('not_active');
  });

  it.each(CLASSES)('%s gets the whole set for 26 embers, each piece once', (classId, big, head) => {
    const ready = row('quest.last_ember', '', { stage: 2, counts: { a: 1, b: 1, c: 1 } });
    const a = atIgnac(classId, {
      done: [...BEFORE, 'quest.three_things'],
      active: [ready],
      things: [[EMBER, 26]],
    });
    a.talk();
    expect(a.handIn('quest.last_ember')).toBe('ok');
    expect(a.has(big)).toBe(1);
    const exchange = ['head', 'gloves', 'leggings', 'boots'].map((id) => `quest.embers_for_${id}`);
    // All four at once: the same embers count for each until they are gone.
    a.talk();
    for (const id of exchange) expect(a.accept(id), id).toBe('ok');
    for (const id of exchange) {
      a.talk();
      expect(a.handIn(id), id).toBe('ok');
      expect(a.accept(id), id).toBe('already_done');
    }
    expect(a.has(EMBER)).toBe(0);
    for (const id of [head, 'item.keeper_gloves', 'item.keeper_leggings', 'item.keeper_boots'])
      expect(a.has(id), id).toBe(1);
  });

  it('a contract over midnight is paid once and today’s one can be taken at once', () => {
    const a = atIgnac('class.warden', {
      done: [...BEFORE, 'quest.three_things', 'quest.last_ember'],
      active: [row('contract.kept_flame', '2027-01-08', { counts: { a: 1 } })],
    });
    a.trusted(QUESTS_COMMANDS.dayChanged, { day: '2027-01-09' });
    a.wait(0.5);
    a.talk();
    expect(a.accept('contract.kept_flame')).toBe('already_active');
    expect(a.handIn('contract.kept_flame')).toBe('ok');
    expect(a.has(EMBER)).toBe(3);
    a.talk();
    expect(a.accept('contract.kept_flame')).toBe('ok');
    expect(a.log().active.get('contract.kept_flame')).toMatchObject({
      period: '2027-01-09',
      counts: {},
    });
    a.talk();
    expect(a.handIn('contract.kept_flame')).toBe('not_ready');
    expect(a.has(EMBER)).toBe(3);
  });
});
