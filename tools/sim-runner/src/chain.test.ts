/**
 * R2.3 (docs/milestones/R2.md §20.2): „Cizí oheň“ on the real content. Every way through it can be played alone by both classes, by
 * three and by five, also when the server falls in every step; its places are where they can be fought for; what stays afterwards
 * takes nothing from anybody.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import { chainOf, type ContentBundle, type EventChain } from '@ronnage/content-schema';
import {
  applyDamage,
  chainStateOf,
  Dead,
  EventMob,
  EVENTS_COMMANDS,
  GAME_MODULES,
  hazardAt,
  hazardGridFor,
  Mob,
  NPC_WALK_COMMANDS,
  Position,
  slotsOfBand,
  SPAWN_COMMANDS,
  type Point2,
  type Simulation,
} from '@ronnage/sim';
import { startNodeOf, type ChainFacts } from '@ronnage/shared';
import { contextOf, createTestSimulation } from '@ronnage/sim/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { ASH_BAND, campsOnly } from './camps';
import { FOREIGN_FIRE, fieldOf, HIGH_WATER, playChain } from './chain-player';
import { CHAIN_GEAR, CHAIN_LEVEL, CHAIN_WAYS, chainPlays, evaluatePlay } from './chain-scenario';
import { hourOf } from './tide-hour';

const ZONE_ID = 'zone.greenhollow';
const WARDEN = 'class.warden';
const MAGE = 'class.rune_mage';

let content: ContentBundle;
let chain: EventChain;
beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(JSON.stringify(result.issues.slice(0, 5)));
  content = result.bundle;
  chain = chainOf(content.events, FOREIGN_FIRE)!;
});

const metres = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.z - b.z);

describe('every way through „Cizí oheň“', () => {
  it('one warden, one mage, three and five come to every end; so do the two alone when the server falls in every step', () => {
    const problems: string[] = [];
    let plays = 0;
    for (const { name, problems: found } of chainPlays(content, 42)) {
      plays += 1;
      problems.push(...found.map((problem) => `${name}: ${problem}`));
    }
    expect(problems).toEqual([]);
    expect(plays).toBe(30 + 20);
  });

  it('what a server that fell had given is no hindrance for the next one: every seed comes to its end', () => {
    const problems = [1, 9, 14, 16].flatMap((seed) => {
      const play = playChain({
        content,
        party: [WARDEN],
        level: CHAIN_LEVEL,
        gear: CHAIN_GEAR,
        seed,
        restarts: true,
      });
      return evaluatePlay(CHAIN_WAYS[0]!, [WARDEN], play).map((problem) => `${seed}: ${problem}`);
    });
    expect(problems).toEqual([]);
  });

  it('the same seed plays the same', () => {
    const play = () =>
      playChain({ content, party: [MAGE], level: 16, gear: 'highland', seed: 7 }).digest;
    expect(play()).toBe(play());
  });
});

describe('P5: „Velká voda“ goes by the sea', () => {
  const play = (options: Partial<Parameters<typeof playChain>[0]> = {}) =>
    playChain({
      ...{ content, party: [WARDEN], level: 20, gear: 'beacon', seed: 3, chainId: HIGH_WATER },
      ...options,
    });
  const high = () => chainOf(content.events, HIGH_WATER)!;

  it('holding out ends 97 s into the rising water, whenever the lamps were lit', () => {
    const { steps, violations } = play();
    expect(violations).toEqual([]);
    const boat = steps.find(({ step }) => step === 'stranded')!;
    expect(boat.outcome).toBe('success');
    // Three to seven and a half minutes (T2.md §2, design §7.4).
    expect(boat.seconds).toBeGreaterThan(180);
    expect(boat.seconds).toBeLessThan(450);
    expect(boat.mostAlive).toBeLessThanOrEqual(high().max_alive);
  });

  it('by a command at any hour it goes through as well, at the latest by the limits of its steps', () => {
    const problems = [400, 800, 1000, 1300].flatMap((intoS) => {
      const sim = createTestSimulation({
        modules: GAME_MODULES,
        content: fieldOf({ ...content, quests: content.quests! }, high()),
      });
      const command = (type: string, payload: unknown) =>
        sim.enqueue({ type, actor: null, payload });
      const tide = content.zones[ZONE_ID]!.tide!;
      command(NPC_WALK_COMMANDS.worldClock, { epochMs: hourOf(tide, 'ebb', intoS) });
      command(EVENTS_COMMANDS.start, { eventId: HIGH_WATER });
      sim.bus.on('events.chain_changed', ({ chainId, saveId, awaited }) => {
        if (awaited) command(EVENTS_COMMANDS.chainSaved, { chainId, saveId });
      });
      const ends: string[] = [];
      sim.bus.on('events.chain_step_ended', ({ step, outcome }) => ends.push(`${step} ${outcome}`));
      // Nobody is there: the lamps stay out, the track is lost at the latest after ten minutes.
      for (let i = 0; i < 17 * 600 && chainStateOf(sim.world, HIGH_WATER)?.aftermath == null; i++)
        sim.step();
      const left = chainStateOf(sim.world, HIGH_WATER)?.aftermath?.id;
      const went = `${ends.join(', ')} -> ${left}`;
      return went === 'lamps failure, dragged failure -> murk' ? [] : [`${intoS}: ${went}`];
    });
    expect(problems).toEqual([]);
  });
});

describe('one player alone, gear of the shops, one draught, four marks of five left', () => {
  const SEEDS = 10;
  /** How often a step was won, and how many deaths it cost. */
  const table = (classId: string, level: number, gear: 'highland' | 'beacon', only: string) => {
    let [won, deaths] = [0, 0];
    for (let seed = 1; seed <= SEEDS; seed++) {
      const { steps, violations } = playChain({
        content,
        party: [classId],
        level,
        gear,
        seed,
        only,
      });
      expect(violations).toEqual([]);
      expect(steps.map(({ step }) => step)).toEqual([only]);
      if (steps[0]!.outcome === 'success') won += 1;
      deaths += steps[0]!.deaths;
    }
    return { won, deaths };
  };

  it.each([
    [WARDEN, 15, 'highland'],
    [MAGE, 15, 'highland'],
    [WARDEN, 18, 'beacon'],
    [MAGE, 18, 'beacon'],
  ] as const)(
    '%s of level %i holds the road and the store, and catches the Popelmistr',
    (classId, level, gear) => {
      const [smoke, store, trail] = ['smoke', 'store', 'trail'].map((step) =>
        table(classId, level, gear, step),
      );
      const text = JSON.stringify({ smoke, store, trail });
      expect(smoke!.won, text).toBeGreaterThanOrEqual(0.9 * SEEDS);
      expect(store!.won, text).toBeGreaterThanOrEqual(0.9 * SEEDS);
      // He is a strong one: below 18 it may cost a second try, the step has time for it.
      expect(trail!.won, text).toBeGreaterThanOrEqual((level === 18 ? 0.9 : 0.8) * SEEDS);
      if (level === 18) expect(trail!.deaths, text).toBeLessThanOrEqual(0.2 * SEEDS);
    },
    120_000,
  );
});

describe('a town is full of people', () => {
  /** At the traders and where one comes back to life. */
  const IDLE: Point2[] = [
    { x: 828, z: 744 },
    { x: 825.5, z: 749.5 },
    { x: 830, z: 739 },
    { x: 837, z: 743 },
  ];

  it('whoever trades or rests in the camp makes no step bigger, whoever stands at its mark does', () => {
    const { scale, steps } = chain;
    const zone = content.zones[ZONE_ID]!;
    const guards = ['npc.soldier_hanus', 'npc.soldier_bela'];
    const reach = content.balance.npc.talk_range_m;
    for (const [id, step] of Object.entries(steps)) {
      const from = (at: Point2) => metres(step.place.center, at);
      // The two at the gate stand where it is fought.
      for (const npc of zone.npcs.filter((one) => !guards.includes(one.npc) && !one.route)) {
        expect(from(npc) - reach, `${id}: ${npc.npc}`).toBeGreaterThan(scale.radius_m);
      }
      for (const { point } of zone.respawn_points!) {
        expect(from(point), id).toBeGreaterThan(scale.radius_m);
      }
      expect(step.place.radius, id).toBeLessThanOrEqual(scale.radius_m);
      if (step.kind === 'defend') {
        expect(from(step.target) + step.breach.radius_m, id).toBeLessThan(scale.radius_m);
        expect(from(step.target), id).toBeLessThan(step.place.radius);
      }
    }
  });

  it.each([WARDEN, MAGE])(
    '%s of level 15 holds the store alone while four others stand about in the camp',
    (classId) => {
      const won = [1, 2, 3, 4, 5].filter((seed) => {
        const { steps } = playChain({
          content,
          party: [classId],
          level: 15,
          gear: 'highland',
          seed,
          only: 'store',
          bystanders: IDLE,
        });
        return steps[0]!.outcome === 'success';
      });
      expect(won.length).toBeGreaterThanOrEqual(4);
    },
    60_000,
  );
});

describe('the places', () => {
  const hunters = () =>
    fieldOf(content, chain).zones[ZONE_ID]!.spawns.flatMap((spawn) => {
      const mob = content.mobs[spawn.mob]!;
      if (mob.ai.type !== 'aggressive') return [];
      const area = content.maps[content.zones[ZONE_ID]!.map!]!.areas.find(
        ({ name }) => 'area' in spawn && name === spawn.area,
      );
      const strolls = mob.ai.wander_m ?? content.balance.ai.wander_radius_m;
      /** From the nearest place this creature can stand at. */
      const to = (at: Point2): number => {
        if (area) {
          const dx = Math.max(area.x - at.x, 0, at.x - area.x - area.width);
          const dz = Math.max(area.z - at.z, 0, at.z - area.z - area.depth);
          return Math.hypot(dx, dz) - strolls;
        }
        const { center, radius } = spawn as { center: Point2; radius: number };
        return metres(center, at) - radius - strolls;
      };
      return [{ mob, to }];
    });

  it('at one fire nobody has woken the guards of the next, and no crack burns whoever puts it out', () => {
    const smoke = chain.steps['smoke']!;
    if (smoke.kind !== 'douse') throw new Error('smoke is no fire');
    const { points, use_radius_m: reach } = smoke.object;
    const sees = Math.max(...smoke.guards.mobs.map(({ mob }) => content.mobs[mob]!.ai.aggro_range));
    for (const [i, a] of points.entries()) {
      for (const b of points.slice(i + 1)) {
        expect(metres(a, b) - smoke.guards.radius).toBeGreaterThan(sees + reach);
      }
    }
    // No crack either: a burn would break the channel.
    const cracks = hazardGridFor(content, ZONE_ID)!;
    for (const { x, z } of points) {
      for (let dx = -reach; dx <= reach; dx += 0.5) {
        for (let dz = -reach; dz <= reach; dz += 0.5) {
          expect(hazardAt(cracks, x + dx, z + dz), `${x + dx}, ${z + dz}`).toBeNull();
        }
      }
    }
    // Nothing else that hunts lives near.
    for (const at of points) {
      for (const { mob, to } of hunters())
        expect(to(at), mob.id).toBeGreaterThan(mob.ai.aggro_range);
    }
  });

  it('the Popelmistr stands where neither the camp nor the hounds see the fight, and Ignác is left in peace', () => {
    const trail = chain.steps['trail']!;
    if (trail.kind !== 'hunt') throw new Error('trail is no hunt');
    const { center, radius } = trail.spawn;
    for (const { mob, to } of hunters()) {
      expect(to(center), mob.id).toBeGreaterThanOrEqual(mob.ai.aggro_range - radius);
      // Nor whoever waits in the middle of the mark.
      expect(to(trail.place.center), mob.id).toBeGreaterThan(mob.ai.aggro_range);
    }
    const ignac = content.zones[ZONE_ID]!.npcs.find(({ npc }) => npc === 'npc.hermit_ignac')!;
    expect(metres(ignac, center)).toBeGreaterThan(30);
  });

  it('whoever stands in the mark of a step is in the area of the chain: after a restart it waits for somebody there', () => {
    const area = content.zones[ZONE_ID]!.areas.find(({ id }) => id === chain.presence!.area)!.rect;
    for (const [id, step] of Object.entries(chain.steps)) {
      const { center, radius } = step.place;
      expect(center.x - radius, id).toBeGreaterThanOrEqual(area.x);
      expect(center.z - radius, id).toBeGreaterThanOrEqual(area.z);
      expect(center.x + radius, id).toBeLessThanOrEqual(area.x + area.width);
      expect(center.z + radius, id).toBeLessThanOrEqual(area.z + area.depth);
      // And what it is about lies in the mark.
      const goals =
        step.kind === 'douse'
          ? step.object.points
          : [step.kind === 'hunt' ? step.spawn.center : step.target];
      for (const goal of goals) expect(metres(goal, center), id).toBeLessThanOrEqual(radius);
    }
  });

  it('those who carry the fire call nobody of the camps', () => {
    const raiders = Object.values(content.mobs).filter(({ id }) => id.startsWith('mob.raid_'));
    expect(raiders).toHaveLength(4);
    for (const { id, ai, xp } of raiders) {
      expect(ai.pack_call?.band, id).not.toBe(ASH_BAND);
      // Half of what their twins give at most: nobody waits for the chain to hunt.
      expect(xp, id).toBeLessThanOrEqual(0.5 * content.mobs[id.replace('raid_', 'ash_')]!.xp);
    }
  });
});

describe('the people', () => {
  it('whoever meets one of them for the first time hears the name first, whatever burns; later what burns', () => {
    const spoken = Object.values(content.dialogues).filter((dialogue) =>
      dialogue.start.some(({ when }) => when?.event?.id === FOREIGN_FIRE),
    );
    expect(spoken).toHaveLength(6);
    const known = Object.keys(chain.steps).map((step) => ({ step, aftermath: null }));
    const states: ChainFacts[] = [
      ...known,
      ...Object.keys(chain.aftermaths).map((aftermath) => ({ step: null, aftermath })),
    ];
    for (const dialogue of spoken) {
      const starts = (firstVisit: boolean, state?: ChainFacts) =>
        startNodeOf(dialogue, {
          level: chain.min_level,
          classId: WARDEN,
          firstVisit,
          ...(state && { events: new Map([[chain.id, state]]) }),
        });
      for (const state of states) expect(starts(true, state), dialogue.id).toBe(starts(true));
      const changed = states.filter((state) => starts(false, state) !== starts(false));
      expect(changed.length, dialogue.id).toBeGreaterThan(0);
    }
  });
});

describe('what stays afterwards', () => {
  const afterwards = (aftermath: string): Simulation => {
    // The three camps are enough: nothing here has to do with the other creatures of the zone.
    const sim = createTestSimulation({
      modules: GAME_MODULES,
      seed: 42,
      content: campsOnly(content),
    });
    sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: ZONE_ID } });
    sim.step();
    const { duration_s } = chain.aftermaths[aftermath]!;
    sim.enqueue({
      type: EVENTS_COMMANDS.chainRestore,
      actor: null,
      payload: {
        chainId: chain.id,
        step: null,
        aftermath,
        aftermathLeftMs: duration_s * 1000,
        nextInMs: chain.pause_s * 1000,
        ageMs: 0,
      },
    });
    for (const { result } of sim.step().commands) expect(result.ok).toBe(true);
    return sim;
  };
  const people = ({ world }: Simulation) =>
    world
      .query(Mob)
      .filter(
        (mob) =>
          !world.has(mob, Dead) &&
          content.mobs[world.require(mob, Mob).templateId]!.ai.pack_call?.band === ASH_BAND,
      );
  const seconds = (sim: Simulation, s: number) => {
    for (let i = 0; i < s * 10; i++) sim.step();
  };

  it('„Tichá noc“: every second one of the camps does not come back, until it is over', () => {
    const sim = afterwards('quiet_night');
    expect(people(sim)).toHaveLength(20);
    expect(slotsOfBand(contextOf(sim), ZONE_ID, ASH_BAND)).toHaveLength(20);
    for (const mob of people(sim)) applyDamage(contextOf(sim), mob, 100_000, null);
    seconds(sim, 90);
    expect(people(sim)).toHaveLength(10);
    seconds(sim, chain.aftermaths['quiet_night']!.duration_s);
    expect(chainStateOf(sim.world, chain.id)?.aftermath).toBeNull();
    expect(people(sim)).toHaveLength(20);
  });

  it('„Dusno“: a pair beside every road into the camp, not on it, and nobody waits for them in the camp', () => {
    const sim = afterwards('smother');
    const { world } = sim;
    const patrol = world.query(EventMob);
    expect(patrol).toHaveLength(6);
    const zone = content.zones[ZONE_ID]!;
    const camp = zone.areas.find(({ id }) => id === 'hlaska_camp')!.rect;
    const map = content.maps[zone.map!]!;
    const roads = new Set(
      ['cobble', 'dirt'].map((ground) => map.ground.palette.indexOf(ground as never)),
    );
    const ground = map.ground.runs.flatMap((_, i, runs) =>
      i % 2 === 0 ? Array.from({ length: runs[i]! }, () => runs[i + 1]!) : [],
    );
    for (const mob of patrol) {
      const { x, z } = world.require(mob, Position);
      const { aggro_range: sees } = content.mobs[world.require(mob, Mob).templateId]!.ai;
      const dx = Math.max(camp.x - x, 0, x - camp.x - camp.width);
      const dz = Math.max(camp.z - z, 0, z - camp.z - camp.depth);
      expect(Math.hypot(dx, dz)).toBeGreaterThan(15);
      for (let gx = Math.floor(x - sees); gx <= x + sees; gx++) {
        for (let gz = Math.floor(z - sees); gz <= z + sees; gz++) {
          if (metres({ x: gx + 0.5, z: gz + 0.5 }, { x, z }) > sees) continue;
          expect(roads.has(ground[gz * map.ground.cols + gx]!), `${x}, ${z}`).toBe(false);
        }
      }
    }
    seconds(sim, chain.aftermaths['smother']!.duration_s + 1);
    expect(world.query(EventMob)).toEqual([]);
  });
});
