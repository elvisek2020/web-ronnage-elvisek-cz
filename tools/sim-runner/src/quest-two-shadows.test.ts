/**
 * R3 (docs/milestones/R3.md §7.2): `quest.two_shadows` over the real content, from Alžběta to Libuše and Ignác, up through the arch, both
 * shadows at the old lamp, the answer and back. The creatures fall by the staff test mode here: whether they are good fights says
 * `second-shadow.test.ts` of the lane „rules“.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import { questCatalogOf, type ContentBundle } from '@ronnage/content-schema';
import {
  ANSWERS_COMMANDS,
  BRANCHES_COMMANDS,
  COMBAT_COMMANDS,
  ENCOUNTERS_COMMANDS,
  findPlayerEntity,
  GAME_MODULES,
  GM_COMMANDS,
  INVENTORY_COMMANDS,
  inventoryOf,
  Level,
  Mob,
  NPC_COMMANDS,
  npcSessionOf,
  Position,
  PRESENCE_COMMANDS,
  Private,
  questLogOf,
  QUESTS_COMMANDS,
  SHOP_COMMANDS,
  type QuestRow,
  TRAVEL_COMMANDS,
} from '@ronnage/sim';
import { autoCommitInventory, createTestSimulation } from '@ronnage/sim/testing';
import { beforeAll, describe, expect, it } from 'vitest';

const ZONE = 'zone.greenhollow';
const TRIAL = 'quest.two_shadows';
const CANDLE = 'item.candle_of_second_thoughts';
const ALZBETA = 'npc.keeper_alzbeta';
const LIBUSE = 'npc.trader_libuse';
const IGNAC = 'npc.hermit_ignac';
const GOES = 'encounter.shadow_goes';
const STAYS = 'encounter.shadow_stays';
/** Does not stack: one piece, one place of the bag. */
const FILLER = 'item.beacon_boots';
const OLDRICH = 'npc.alchemist_oldrich';
const LAMP = { x: 735, z: 601.5 };
type Point = { x: number; z: number };
/** The trial as the database gives it back. */
const trial = (stage: number, counts: Record<string, number>): QuestRow => ({
  questId: TRIAL,
  period: '',
  stage,
  counts,
  points: {},
});
const READY = trial(3, { a: 1, b: 1, c: 1, d: 1, e: 1, f: 1 });

let content: ContentBundle;
beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(JSON.stringify(result.issues.slice(0, 5)));
  content = result.bundle;
}, 900_000);

/** A character of the last level with this story behind it, alone in an empty zone. */
function character(
  classId: string,
  done: string[],
  level = 20,
  { active = [], at = { x: 702, z: 602 } }: { active?: QuestRow[]; at?: Point } = {},
) {
  const sim = createTestSimulation({ modules: GAME_MODULES, seed: 7, content });
  autoCommitInventory(sim);
  const trusted = (type: string, payload: unknown) => sim.enqueue({ type, actor: null, payload });
  trusted(PRESENCE_COMMANDS.spawn, {
    characterId: 'a',
    name: 'Zkouška',
    classId,
    zoneId: ZONE,
    position: { ...at, heading: 0 },
    progress: { level, xp: 0, sp: 1_000 },
  });
  sim.step();
  const entity = findPlayerEntity(sim.world, 'a')!;
  const wait = (seconds: number) => {
    for (let i = 0; i < seconds * 10; i++) sim.step();
  };
  trusted(QUESTS_COMMANDS.restore, { entity, active, done, doneToday: [], unpaid: [] });
  trusted(GM_COMMANDS.super, { entity, speedFactor: 1, health: true, oneHit: true });
  wait(0.5);
  const ask = (type: string, payload: unknown): string => {
    const command = { type, actor: entity, payload };
    sim.enqueue(command);
    const { result } = sim.step().commands.find((own) => own.command === command)!;
    return result.ok ? 'ok' : result.reason;
  };
  const move = (x: number, z: number) => {
    trusted(GM_COMMANDS.teleport, { entity, x, z });
    wait(0.2);
  };
  const talk = (npcId: string) => {
    const { x, z } = content.zones[ZONE]!.npcs.find(({ npc }) => npc === npcId)! as {
      x: number;
      z: number;
    };
    move(x + 1.2, z + 1.2);
    expect(ask(NPC_COMMANDS.interact, { npcId }), npcId).toBe('ok');
    wait(0.5);
  };
  return {
    entity,
    node: () => npcSessionOf(sim.world, entity)!.node,
    place: () => sim.world.require(entity, Position),
    things: () => Object.values(inventoryOf(sim.world, entity)!.items),
    give(itemId: string, qty: number) {
      trusted(INVENTORY_COMMANDS.grant, { entity, itemId, qty });
      wait(0.2);
    },
    trusted,
    wait,
    ask,
    move,
    talk,
    stage: () => questLogOf(sim.world, entity)!.active.get(TRIAL)?.stage,
    isDone: () => questLogOf(sim.world, entity)!.done.has(TRIAL),
    accept: () => ask(QUESTS_COMMANDS.accept, { npcId: ALZBETA, questId: TRIAL }),
    handIn: () => {
      let failed: string | undefined;
      const stop = sim.bus.on('quests.turn_in_failed', ({ reason }) => (failed = reason));
      const taken = ask(QUESTS_COMMANDS.turnIn, { npcId: ALZBETA, questId: TRIAL });
      wait(1);
      stop();
      return failed ?? taken;
    },
    start: (id: string) => ask(ENCOUNTERS_COMMANDS.start, { id }),
    /** The shadow stands up, falls by one blow and lies down. */
    fight(id: string) {
      this.move(LAMP.x, LAMP.z);
      expect(this.start(id), id).toBe('ok');
      this.finish(id);
    },
    finish(id: string = GOES) {
      const shadow = sim.world.query(Mob, Private)[0]!;
      expect(sim.world.require(shadow, Mob).templateId).toBe(content.encounters![id]!.mob);
      wait(content.encounters![id]!.prelude_s + 0.5);
      for (let i = 0; i < 60 && sim.world.exists(shadow); i++) {
        ask(COMBAT_COMMANDS.attack, { entityId: shadow, seq: i + 1 });
        wait(0.5);
      }
      expect(sim.world.query(Mob, Private)).toEqual([]);
      // `encounters` asks for the end of the fight before the next one.
      wait(9);
    },
    purse: () => {
      const { items, currency } = inventoryOf(sim.world, entity)!;
      const candles = Object.values(items).filter(({ itemId }) => itemId === CANDLE);
      return { gold: currency, candles: candles.reduce((sum, { qty }) => sum + qty, 0) };
    },
    progress: () => sim.world.require(entity, Level),
  };
}

const STORY = [
  'quest.ninth_voice',
  'quest.what_they_burn',
  'quest.three_things',
  'quest.last_ember',
];

describe('the trial „Dva stíny“', () => {
  it('is asked only behind chapter 7 and at the last level, by Alžběta', () => {
    const early = character('class.warden', STORY.slice(0, -1));
    early.talk(ALZBETA);
    expect(early.accept()).toBe('requires');
    const young = character('class.warden', STORY, 19);
    young.talk(ALZBETA);
    expect(young.accept()).toBe('level_too_low');
    const ready = character('class.warden', STORY);
    ready.talk(ALZBETA);
    expect(ready.accept()).toBe('ok');
  });

  it.each([
    ['class.warden', [LIBUSE, IGNAC], [GOES, STAYS], 'stay'],
    ['class.rune_mage', [IGNAC, LIBUSE], [STAYS, GOES], 'go'],
  ] as const)(
    '%s walks it to the end, people and shadows in any order',
    (classId, people, shadows, answer) => {
      const a = character(classId, STORY);
      const before = { ...a.purse(), ...a.progress() };
      a.talk(ALZBETA);
      expect(a.accept()).toBe('ok');
      // The lamp wants nothing before one has listened to both.
      a.move(LAMP.x, LAMP.z);
      expect(a.start(shadows[0])).toBe('not_needed');
      for (const person of people) {
        expect(a.stage()).toBe(0);
        a.talk(person);
      }
      expect(a.stage()).toBe(1);

      // Ignác stands beside the arch, and last_ember opened it for good.
      a.move(705.5, 600);
      expect(a.ask(TRAVEL_COMMANDS.portal, { portalId: 'hlaska_up' })).toBe('ok');
      a.wait(5);
      expect(a.stage()).toBe(2);

      a.fight(shadows[0]);
      // One half is not enough.
      expect(a.stage()).toBe(2);
      a.fight(shadows[1]);
      expect(a.stage()).toBe(3);

      // A lent answer is none, and without one Alžběta has nothing to hear.
      a.trusted(BRANCHES_COMMANDS.lend, { entity: a.entity, answer, rank: 3 });
      a.talk(ALZBETA);
      expect(a.handIn()).toBe('not_ready');
      expect(a.ask(ANSWERS_COMMANDS.choose, { answer })).toBe('too_far');
      a.move(LAMP.x, LAMP.z);
      expect(a.ask(ANSWERS_COMMANDS.choose, { answer })).toBe('ok');
      a.wait(0.2);
      a.talk(ALZBETA);
      expect(a.handIn()).toBe('ok');
      expect(a.isDone()).toBe(true);
      const after = { ...a.purse(), ...a.progress() };
      expect(after).toEqual({ ...before, gold: before.gold + 600, candles: 1 });
      // Once is once.
      expect(a.accept()).toBe('already_done');
    },
  );

  it('goes on from every step it was left at, and an answer given before a crash counts', () => {
    // One shadow beaten, the other not: the beaten one comes again too, and counts no second time.
    const half = character('class.warden', STORY, 20, {
      active: [trial(2, { a: 1, b: 1, c: 1, d: 1 })],
    });
    half.move(LAMP.x, LAMP.z);
    half.fight(GOES);
    expect(half.stage()).toBe(2);
    half.fight(STAYS);
    expect(half.stage()).toBe(3);
    // Now it decides: the card offers both again, and they come.
    half.fight(STAYS);
    half.fight(GOES);
    expect(half.stage()).toBe(3);
    // Dropped and taken again it begins anew, but nobody asks twice for an answer that is already there.
    half.trusted(BRANCHES_COMMANDS.restore, { entity: half.entity, answer: 'go', rank: 2 });
    half.wait(0.2);
    expect(half.ask(QUESTS_COMMANDS.abandon, { questId: TRIAL })).toBe('ok');
    half.move(LAMP.x, LAMP.z);
    expect(half.start(GOES)).toBe('not_needed');
    half.talk(ALZBETA);
    expect(half.accept()).toBe('ok');
    expect(half.stage()).toBe(0);
    half.talk(IGNAC);
    half.talk(LIBUSE);
    half.move(LAMP.x, LAMP.z);
    half.wait(1);
    expect(half.stage()).toBe(2);
    half.fight(STAYS);
    half.fight(GOES);
    expect(half.stage()).toBe(3);
    half.talk(ALZBETA);
    expect(half.handIn()).toBe('ok');
    expect(half.purse()).toMatchObject({ candles: 1 });
  });

  it('a quest dropped in the middle of a fight leaves no shadow and no trace', () => {
    const a = character('class.rune_mage', STORY, 20, {
      active: [trial(2, { a: 1, b: 1, c: 1 })],
    });
    a.move(LAMP.x, LAMP.z);
    expect(a.start(GOES)).toBe('ok');
    expect(a.ask(QUESTS_COMMANDS.abandon, { questId: TRIAL })).toBe('ok');
    a.finish();
    expect(a.stage()).toBeUndefined();
    a.talk(ALZBETA);
    expect(a.accept()).toBe('ok');
    expect(a.stage()).toBe(0);
  });

  it('a full bag loses nothing and is paid once; a candle finds its stack', () => {
    const { slots } = content.balance.inventory;
    const answered = () => {
      const a = character('class.warden', STORY, 20, { active: [READY] });
      a.trusted(BRANCHES_COMMANDS.restore, { entity: a.entity, answer: 'stay', rank: 1 });
      return a;
    };
    const full = answered();
    for (let i = full.things().length; i < slots; i++) full.give(FILLER, 1);
    const before = full.purse();
    full.talk(ALZBETA);
    expect(full.handIn()).toBe('bag_full');
    expect([full.purse(), full.isDone()]).toEqual([before, false]);
    const { instanceId } = full.things()[0]!;
    expect(full.ask(INVENTORY_COMMANDS.destroy, { instanceId })).toBe('ok');
    full.wait(1);
    full.talk(ALZBETA);
    expect(full.handIn()).toBe('ok');
    expect(full.purse()).toEqual({ gold: before.gold + 600, candles: 1 });

    const second = answered();
    second.give(CANDLE, 1);
    for (let i = second.things().length; i < slots; i++) second.give(FILLER, 1);
    second.talk(ALZBETA);
    expect(second.handIn()).toBe('ok');
    expect(second.purse().candles).toBe(2);
  });

  it('Oldřich sells the candle for its whole price and a full purse, and nobody can eat it', () => {
    const a = character('class.warden', [...STORY, TRIAL]);
    const buy = () => {
      a.talk(OLDRICH);
      expect(a.ask(NPC_COMMANDS.choose, { npcId: OLDRICH, node: a.node(), option: 'shop' })).toBe(
        'ok',
      );
      const taken = a.ask(SHOP_COMMANDS.buy, {
        npcId: OLDRICH,
        itemId: CANDLE,
        qty: 1,
        total: 1500,
      });
      a.wait(0.5);
      return taken;
    };
    const { gold } = a.purse();
    a.give('currency.gold', 1499 - gold);
    expect(buy()).toBe('not_enough_gold');
    a.give('currency.gold', 1);
    expect(buy()).toBe('ok');
    expect(a.purse()).toEqual({ gold: 0, candles: 1 });
    const { instanceId } = a.things().find(({ itemId }) => itemId === CANDLE)!;
    expect(a.ask(INVENTORY_COMMANDS.use, { instanceId })).toBe('not_usable');
    expect(a.purse().candles).toBe(1);
  });

  it('nobody is stuck in the lamp that was not there before', () => {
    const { at } = content.encounters![GOES]!.object;
    for (const [dx, dz] of [
      [-0.3, -0.3],
      [0.3, 0.3],
    ] as const) {
      const a = character('class.warden', STORY, 20, { at: { x: at.x + dx, z: at.z + dz } });
      const { x, z } = a.place();
      expect(Math.hypot(x - at.x, z - at.z)).toBeGreaterThan(1);
    }
  });

  it('shows the way: to people first, then to the arch, then to the lamp', () => {
    const hints = questCatalogOf(content)!.hints[TRIAL]!;
    const { at } = content.encounters![GOES]!.object;
    const lamp = [{ shape: 'point', zone: ZONE, ...at }];
    expect([hints.d, hints.e, hints.f]).toEqual([lamp, lamp, lamp]);
    for (const id of ['a', 'b', 'c'] as const) expect(hints[id], id).toHaveLength(1);
  });
});
