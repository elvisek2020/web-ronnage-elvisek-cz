/** M4.19: what the bots of the life read from the real content (`pnpm content:build` first). */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseContentBundle, rareHuntsOf, type NpcRoute } from '@ronnage/content-schema';
import {
  botGridFor,
  isReachable,
  questWorldOf,
  seededRandom,
  shopWorldOf,
} from '@ronnage/loadtest/kit';
import type { InventoryItemView, QuestLogMessage } from '@ronnage/protocol';
import { tideKindAt } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import { questSteps, wantedItems, withEntry } from '../src/life/errand';
import { betterPiece, draught } from '../src/life/gear';
import { chainPlaceKey, distance, LifeWorld } from '../src/life/world';
import { contentForBots } from '../src/rare';
import { loadDestination, peopleInReach } from '../src/load/load-bot';

const BUNDLE = fileURLToPath(new URL('../../../content/dist/content.bundle.json', import.meta.url));

/** H1: the quests of the castle Strážov. */
const CASTLE = [
  'quest.light_in_the_castle',
  'quest.eight_spoons',
  'quest.the_round',
  'quest.fell_asleep',
];
/** A side quest bots take as well. */
const FOR_ANYBODY = 'quest.longear_pillows';

describe.skipIf(!existsSync(BUNDLE))('real content', () => {
  const content = parseContentBundle(JSON.parse(readFileSync(BUNDLE, 'utf8')));
  const rules = content.bots!.life;
  const zone = Object.values(content.zones).find((z) => z.spawns.length > 0)!;
  const world = new LifeWorld(content, content.classes['class.warden']!.starting_zone, rules);
  const cap = content.balance.xp_curve.max_level;

  it('every level finds enough grounds to spread 50 bots over', () => {
    for (let level = 1; level <= cap; level++) {
      const grounds = world.grounds.filter(
        (g) =>
          g.level !== null &&
          g.level >= level - rules.prey.below &&
          g.level <= level + rules.prey.above &&
          g.danger <= level + rules.prey.above &&
          world.suits(g.region, level),
      );
      expect(grounds.length, `level ${level}`).toBeGreaterThanOrEqual(8);
    }
  });

  it('knows no rare or strong creature, and only spots where one can stand', () => {
    const random = seededRandom(1);
    const strong = zone.spawns.filter((s) => content.mobs[s.mob]?.rank !== 'normal');
    expect(world.grounds.length).toBeLessThanOrEqual(zone.spawns.length - strong.length);
    for (const ground of world.grounds) {
      const spot = world.spotIn(ground, random);
      expect(spot && isReachable(world.grid, spot.x, spot.z), JSON.stringify(ground)).toBe(true);
    }
  });

  it('hunts no creature that is a person: the camps of the Popeláři are for players (R2.2)', () => {
    // P2: and the Bdělí in their pairs.
    const band = Object.values(content.mobs).filter(({ ai }) =>
      ['ash_people', 'vigil'].includes(ai.pack_call?.band ?? ''),
    );
    // R2.3: those who carry the fire of the chain are people too; they live nowhere. P5: nor do those of the tide.
    const raiders = Object.keys(content.mobs).filter((id) => /^mob\.(raid|flood)_/.test(id));
    expect(raiders).toHaveLength(8);
    const own = Object.values(content.encounters!)
      .map(({ mob }) => mob)
      .filter((mob) => content.mobs[mob]?.appearance.person);
    expect(own).toHaveLength(4);
    expect([...world.creaturePeople].sort()).toEqual(
      // R2.4, R3: and the creatures of private fights, the guardian of the fire and two shadows, HN: Nikdo.
      [...band.map(({ id }) => id), ...raiders, ...own].sort(),
    );
    const camps = zone.spawns.filter(({ mob }) => world.creaturePeople.has(mob));
    expect(camps).toHaveLength(32);
    for (const spawn of camps) {
      if (!('center' in spawn)) throw new Error(`${spawn.mob} lives in a circle`);
      const { x, z } = spawn.center;
      expect(world.grounds.filter((ground) => ground.x === x && ground.z === z)).toEqual([]);
    }
  });

  it('no ground, place or person leads into the castle: it belongs to the players (H1)', () => {
    const { rect } = zone.areas.find(({ id }) => id === 'strazov')!;
    const inside = ({ x, z }: { x: number; z: number }) =>
      x >= rect.x && x <= rect.x + rect.width && z >= rect.z && z <= rect.z + rect.depth;
    expect([...world.places, ...world.people].filter(inside)).toEqual([]);
    const random = seededRandom(5);
    for (const ground of world.grounds)
      for (let i = 0; i < 5; i++) {
        const spot = world.spotIn(ground, random);
        if (spot) expect(inside(spot), JSON.stringify(ground)).toBe(false);
      }
  });

  it('takes no quest that begins, ends or leads into the castle (H1)', () => {
    const all = content.quests!.quests.map(({ id }) => id as string);
    expect(all).toEqual(expect.arrayContaining(CASTLE));
    for (const { quests } of [world.quests!, world.questWorld!.quests]) {
      const known = quests.map(({ id }) => id as string);
      expect(known.filter((id) => CASTLE.includes(id))).toEqual([]);
      // Rostislav, who sends one there, has others.
      expect(known).toContain('quest.granite_for_wall');
    }
  });

  it('no ground, place, town or person leads onto burning ground', () => {
    const random = seededRandom(7);
    const all = botGridFor(content, world.zoneId);
    // The new map has such ground, and it can be walked on.
    const burning = world.hazards!.hurts.reduce(
      (sum, hurts, i) => sum + (hurts && all.reachable[i]! ? 1 : 0),
      0,
    );
    expect(burning).toBeGreaterThan(1000);
    for (const ground of world.grounds) {
      for (let i = 0; i < 40; i++) {
        const spot = world.spotIn(ground, random);
        expect(spot && !world.hurts(spot), JSON.stringify(ground)).toBe(true);
      }
    }
    for (const at of [...world.places, ...world.towns, ...world.people]) {
      for (const metres of [2, 6, 24, 70]) {
        for (let i = 0; i < 20; i++) {
          const spot = world.near(at, metres, random);
          // The middle of a signpost or a hall is no place to stand: null is a fair answer.
          expect(spot && world.hurts(spot)).not.toBe(true);
        }
      }
    }
  });

  it('P1: no goal lies in a gully, also where one leads right past it', () => {
    const { hazards } = world;
    const { ground } = hazards!.sea!;
    const random = seededRandom(3);
    const isGully = (x: number, z: number) => tideKindAt(ground, x, z) === 'gully';
    let gullies = 0;
    world.grid.reachable.forEach((fits, i) => {
      const { cellSize, cols } = world.grid;
      const [x, z] = [((i % cols) + 0.5) * cellSize, (Math.floor(i / cols) + 0.5) * cellSize];
      if (isGully(x, z)) {
        gullies++;
        if (fits) throw new Error(`a goal in a gully at ${x}, ${z}`);
      }
    });
    expect(gullies).toBeGreaterThan(40_000);
    const beside = zone.tide!.gullies.flatMap(({ line }) => line.map(([x, z]) => ({ x, z })));
    for (const at of [...world.places, ...world.towns, ...world.people, ...beside]) {
      for (const metres of [2, 6, 24, 70]) {
        for (let i = 0; i < 20; i++) {
          const spot = world.near(at, metres, random);
          expect(spot && isGully(spot.x, spot.z)).not.toBe(true);
        }
      }
    }
  });

  it('its herds are mixed: a beginner is sent to no ground with a hunter in it', () => {
    const spawned = zone.spawns.reduce((sum, { count }) => sum + count, 0);
    expect(spawned).toBeGreaterThan(1000);
    expect(world.grounds.some((g) => g.level !== null && g.danger > g.level)).toBe(true);
    const spawn = world.grid.spawn;
    const beginners = world.grounds.filter(
      (g) => g.level !== null && g.level <= 1 + rules.prey.above && world.suits(g.region, 1),
    );
    expect(beginners.length).toBeGreaterThanOrEqual(15);
    for (const g of beginners) {
      expect(g.danger, JSON.stringify(g)).toBeLessThanOrEqual(1 + rules.prey.above);
      expect(distance(g, spawn)).toBeLessThanOrEqual(rules.trip_m);
    }
  });

  it('takes no quest for a rare creature, and nothing waits for such a quest', () => {
    const hunts = Object.keys(rareHuntsOf(content.quests!, content.zones));
    expect(hunts.length).toBeGreaterThan(0);
    // Contracts are drawn from the whole board: one of them could not just be left out.
    expect(hunts.every((id) => id.startsWith('quest.'))).toBe(true);
    // M6.5: nor one that needs somebody on the road. R2.2: nor the chapter that leads into the camps of the Popeláři.
    const chapter = content
      .quests!.quests.filter((quest) => quest.chapter === 'who_fed_the_fire')
      .map(({ id }) => id);
    expect(chapter).toHaveLength(5);
    // R3: nor the trial at the old lamp, a bot has no answer.
    // P2 to P5: nor chapter 9, which leads to the Bdělí and into two fights of one's own.
    const sea = content
      .quests!.quests.filter((quest) => quest.chapter === 'where_the_sea_goes')
      .map(({ id }) => id);
    expect(sea).toHaveLength(7);
    const left = [
      ...hunts,
      ...['quest.letter_without_address', 'quest.coach_in_sand', 'quest.two_shadows'],
      ...chapter,
      ...sea,
      // D2: nor the one that brings a companion, once it is among them (awake).
      ...Object.values(content.companions ?? {})
        .map(({ quest }) => quest.id)
        .filter((id) => content.quests!.quests.some((quest) => quest.id === id)),
      ...CASTLE,
    ];
    for (const quests of [world.quests!.quests, world.questWorld!.quests.quests]) {
      expect(quests).toHaveLength(content.quests!.quests.length - left.length);
      // R2.4: the exchange of embers stays and never opens: it asks for the last quest of that chapter.
      const ids = quests.map(({ id }) => id as string);
      for (const id of left) expect(ids).not.toContain(id);
    }
  });

  it('takes no part in an event: no quest, no board with such a contract, and it knows the places (R2.3)', () => {
    const quests = content.quests!;
    const quest = quests.quests.find(({ id }) => id === FOR_ANYBODY);
    const [board, ...boards] = quests.boards;
    const part = { id: 'a', kind: 'event', event: 'event.test', outcome: 'any' } as const;
    // R2.4: nor a fight on the top of Černá Hláska.
    const alone = { id: 'a', kind: 'encounter', encounter: 'encounter.test' } as const;
    // R3: nor has it an answer.
    const answer = { id: 'a', kind: 'answer' } as const;
    const place = { center: { x: 400, z: 300 }, radius: 20 };
    const asked = {
      ...content,
      quests: {
        ...quests,
        quests: [
          ...quests.quests,
          { ...quest!, id: 'quest.test_event' as const, stages: [{ objectives: [part] }] },
          { ...quest!, id: 'quest.test_answer' as const, stages: [{ objectives: [answer] }] },
          { ...quest!, id: 'quest.test_event_alone' as const, stages: [{ objectives: [alone] }] },
        ],
        boards: [
          {
            ...board!,
            contracts: [
              ...board!.contracts,
              { ...board!.contracts[0]!, id: 'contract.test_event' as const, objective: part },
            ],
          },
          ...boards,
          {
            ...board!,
            id: 'test_event_alone',
            contracts: [{ ...board!.contracts[0]!, objective: alone }],
          },
        ],
      },
      events: {
        ...content.events!,
        chains: [{ id: 'event.test', zone: zone.id, steps: { smoke: { place } } }],
      },
    } as unknown as typeof content;
    const own = new LifeWorld(asked, zone.id, rules);
    for (const known of [own.quests!, own.questWorld!.quests]) {
      expect(JSON.stringify(known.quests)).not.toContain('test_event');
      // The boards of Ignác and P5 Háta have the contracts of the real chains and are left out as well.
      expect(JSON.stringify(known.boards)).not.toContain('contract.foreign_fire');
      expect(JSON.stringify(known.boards)).not.toContain('contract.high_water');
      expect(known.boards).toHaveLength(boards.length - 2);
    }
    const key = chainPlaceKey('event.test', 'smoke');
    expect(own.isInvaded(key, { x: 410, z: 300 })).toBe(true);
    expect(own.isInvaded(key, { x: 400 + 25 + rules.yield.retreat_m, z: 300 })).toBe(false);
    expect(own.isInvaded('event.test', { x: 400, z: 300 })).toBe(false);
  });

  it('leaves what the sea brings and opens to players, and finds nobody where a story has not put him (P3, P4)', () => {
    const quests = content.quests!;
    const [board] = quests.boards;
    const quest = quests.quests.find(({ id }) => id === FOR_ANYBODY);
    const kill = { id: 'a', kind: 'kill', mobs: ['mob.landlord'], count: 1 } as const;
    const dig = { id: 'a', kind: 'use', object: 'pearl_oyster', count: 1 } as const;
    const contract = board!.contracts[0]!;
    const asked = {
      ...content,
      quests: {
        ...quests,
        quests: [quest!, { ...quest!, id: 'quest.test_dig', stages: [{ objectives: [dig] }] }],
        boards: [
          board!,
          { ...board!, id: 'test_rent', contracts: [{ ...contract, objective: kill }] },
          { ...board!, id: 'test_pearls', contracts: [{ ...contract, objective: dig }] },
        ],
      },
    } as unknown as typeof content;
    const known = new LifeWorld(asked, zone.id, rules);
    expect(known.quests!.quests.map(({ id }) => id)).toEqual([quest!.id]);
    expect(known.quests!.boards.map(({ id }) => id)).toEqual([board!.id]);
    const visitors = zone.spawns.filter(({ phase }) => phase);
    expect(visitors.length).toBeGreaterThan(0);
    for (const spawn of visitors) {
      if (!('center' in spawn)) throw new Error(`${spawn.mob} lives in a circle`);
      const { x, z } = spawn.center;
      expect(world.grounds.some((ground) => ground.x === x && ground.z === z)).toBe(false);
    }
    // Kašpar sits at the stone for everybody who does not know the end of the story, and only there.
    const rows = zone.npcs.filter(({ npc }) => npc === 'npc.sleepless_kaspar');
    expect(rows).toHaveLength(2);
    const seen = world.people.filter(({ npcId }) => npcId === 'npc.sleepless_kaspar');
    expect(seen.map(({ x, z }) => ({ x, z }))).toEqual(
      rows.filter(({ when }) => when?.quest_open).map(({ x, z }) => ({ x, z })),
    );
  });

  it('D2: never asks for the quest that brings a companion, awake or asleep', () => {
    const own = Object.values(content.companions ?? {}).map(({ quest }) => quest);
    expect(own.length).toBeGreaterThan(0);
    const others = content.quests!.quests.filter(({ id }) => !own.some((quest) => quest.id === id));
    const awake = { ...content, quests: { ...content.quests!, quests: [...others, ...own] } };
    const known = contentForBots(awake).quests!.quests;
    expect(known.filter(({ id }) => own.some((quest) => quest.id === id))).toEqual([]);
    expect(known).toEqual(contentForBots(content).quests!.quests);
  });

  it('knows what stands in the way of players: people, stones, things of quests', () => {
    const [reeve] = zone.npcs;
    const [stone] = zone.waystones ?? [];
    const thing = content.quests?.objects[0]?.points[0];
    const random = seededRandom(3);
    for (const at of [reeve, stone, thing]) {
      expect(world.isInTheWay({ x: at!.x + 2, z: at!.z })).toBe(true);
    }
    // Room enough to rest in every settlement.
    for (const town of world.towns) {
      const spots = Array.from({ length: 40 }, () => world.near(town, 24, random, 4));
      expect(spots.filter((at) => at && !world.isInTheWay(at)).length).toBeGreaterThan(8);
    }
  });

  it('visits nobody who walks, takes no quest that needs them and keeps their stops free (M6.5)', () => {
    const npc = content.quests!.quests.find(({ id }) => id === FOR_ANYBODY)!.giver;
    const stops = [
      { x: 300, z: 300 },
      { x: 340, z: 300 },
    ];
    const npcs = zone.npcs.map((row) =>
      row.npc === npc ? { ...row, route: { stops } as unknown as NpcRoute } : row,
    );
    const walking = { ...content, zones: { ...content.zones, [zone.id]: { ...zone, npcs } } };
    const other = new LifeWorld(walking, zone.id, rules);
    expect(world.people.some((person) => person.npcId === npc)).toBe(true);
    expect(other.people).toHaveLength(world.people.length - 1);
    expect(other.people.some((person) => person.npcId === npc)).toBe(false);
    for (const quests of [other.quests!.quests, other.questWorld!.quests.quests]) {
      expect(JSON.stringify(quests)).not.toContain(`"${npc}"`);
      expect(quests.length).toBeGreaterThan(0);
    }
    expect(stops.map((at) => other.isInTheWay({ x: at.x + 1, z: at.z }))).toEqual([true, true]);
    // The load test visits people by the same lists.
    const lists = JSON.stringify([shopWorldOf(walking).traders, questWorldOf(walking)!.people]);
    expect(lists).not.toContain(`"${npc}"`);
  });

  it('has places to walk to and people to talk to in reach of a beginner', () => {
    const spawn = world.grid.spawn;
    const near = (at: { x: number; z: number }) => distance(at, spawn) <= rules.trip_m;
    expect(
      world.places.filter((p) => near(p) && world.safe(p.region, 1)).length,
    ).toBeGreaterThanOrEqual(5);
    expect(world.people.filter((p) => near(p) && p.trader).length).toBeGreaterThanOrEqual(1);
    expect(world.towns.every((town) => town.town !== null && town.region !== null)).toBe(true);
  });

  const log = (more: Partial<QuestLogMessage> = {}): QuestLogMessage => ({
    available: true,
    day: '2026-12-23',
    resetInS: 1000,
    acceptedToday: 0,
    active: [],
    done: [],
    doneToday: [],
    ...more,
  });
  const own = { ...world.grid.spawn, level: 1, classId: 'class.warden' };
  const bag = new Map<string, InventoryItemView>();
  const entry = (questId: string, stage = 0, counts: Record<string, number> = {}) => ({
    questId,
    period: '',
    stage,
    counts,
  });

  it('starts the story, follows it and hands it in', () => {
    const first = questSteps(world, log(), bag, own);
    expect(first.length).toBeGreaterThan(0);
    expect(first.every((step) => step.kind === 'visit')).toBe(true);
    const quest = content.quests!.quests.find(
      (q) => q.min_level === 1 && q.stages[0]?.objectives[0]?.kind === 'talk',
    )!;
    const [objective] = quest.stages[0]!.objectives;
    const running = questSteps(world, log({ active: [entry(quest.id)] }), bag, own);
    expect(running[0]).toMatchObject({
      kind: 'talk',
      person: { npcId: objective?.kind === 'talk' ? objective.npc : '' },
    });
    const done = { active: [entry(quest.id, 0, { [objective!.id]: 1 })] };
    expect(questSteps(world, log(done), bag, own)[0]).toMatchObject({
      kind: 'visit',
      person: { npcId: quest.turn_in ?? quest.giver },
    });
    expect(questSteps(world, log({ ...done, available: false }), bag, own)).toEqual([]);
    expect(questSteps(world, null, bag, own)).toEqual([]);
  });

  it('hunts what a quest asks for and keeps what it has to bring', () => {
    const kill = content.quests!.quests.find((q) => q.stages[0]?.objectives[0]?.kind === 'kill')!;
    const [step] = questSteps(world, log({ active: [entry(kill.id)] }), bag, own);
    expect(step?.kind).toBe('hunt');
    if (step?.kind === 'hunt') expect(step.only?.size).toBeGreaterThan(0);
    const deliver = content.quests!.quests.find((q) =>
      q.stages.flatMap((s) => s.objectives).some((o) => o.kind === 'deliver'),
    )!;
    expect(wantedItems(log({ active: [entry(deliver.id)] }), world).size).toBeGreaterThan(0);
    expect(wantedItems(null, world).size).toBe(0);
  });

  it('keeps the quest log like the messages say', () => {
    const one = withEntry(log(), 'quest.a', entry('quest.a'));
    expect(one.active).toHaveLength(1);
    expect(withEntry(one, 'quest.a', entry('quest.a', 1)).active).toEqual([entry('quest.a', 1)]);
    expect(withEntry(one, 'quest.a', null).active).toEqual([]);
  });

  it('wears the better piece its class and level allow, and drinks the weakest draught', () => {
    const weapons = Object.values(content.items)
      .filter(
        (i) => i.slot === 'right_hand' && i.classes?.includes('class.warden') && i.req_level <= 6,
      )
      .sort((a, b) => a.price - b.price);
    const [weak, strong] = [weapons[0]!, weapons.at(-1)!];
    const row = (slot: string, itemId: string): [string, InventoryItemView] => [
      slot,
      { slot, itemId, instanceId: `i-${itemId}`, qty: 1 },
    ];
    const worn = new Map([row('equip:right_hand', weak.id), row('bag:0', strong.id)]);
    expect(betterPiece(worn, content.items, 6, 'class.warden')).toBe(`i-${strong.id}`);
    expect(betterPiece(worn, content.items, 1, 'class.warden')).toBeNull();
    expect(betterPiece(worn, content.items, 6, 'class.rune_mage')).toBeNull();
    const draughts = Object.values(content.items)
      .filter((i) => i.use?.kind === 'restore_hp')
      .sort((a, b) => a.price - b.price);
    const carried = new Map(draughts.map((d, i) => row(`bag:${i}`, d.id)).reverse());
    expect(draught(carried, content.items, cap)).toBe(`i-${draughts[0]!.id}`);
    expect(draught(new Map(), content.items, cap)).toBeNull();
  });

  describe('load test', () => {
    const anchor = { x: 80, z: 90 };
    const gathered = { mode: 'load', count: 50, place: 'gathered', anchor } as const;
    const radius = content.bots!.load.gather_radius_m;

    it('gathered bots walk only within the radius around the character', () => {
      const random = seededRandom(3);
      for (let i = 0; i < 300; i++) {
        const to = loadDestination(gathered, radius, world.grid, random);
        expect(to && distance(to, anchor)).toBeLessThanOrEqual(radius + 0.02);
      }
      expect(loadDestination({ ...gathered, place: 'spread' }, radius, world.grid, random)).toBe(
        null,
      );
      expect(loadDestination({ ...gathered, anchor: null }, radius, world.grid, random)).toBe(null);
      expect(loadDestination(null, radius, world.grid, random)).toBe(null);
    });

    it('and visit only people beside it', () => {
      const people = { zone: [...world.people] };
      for (const p of peopleInReach(people, gathered, radius).zone ?? []) {
        expect(distance(p, anchor)).toBeLessThanOrEqual(radius + 6);
      }
      expect(peopleInReach(people, { ...gathered, place: 'spread' }, radius)).toBe(people);
    });
  });
});
