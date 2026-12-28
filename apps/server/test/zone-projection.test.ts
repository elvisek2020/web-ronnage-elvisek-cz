/**
 * The projection looks only at components that are new objects (`rooms/zone-projection.ts`). Here a random fight runs beside a
 * projection that looks at everything in every tick, and both have to write the same bytes: the same fields, in the same order, in the same
 * tick. A module that began to change a component in place would leave the state of the quick one behind.
 */
import { Encoder, StateView } from '@colyseus/schema';
import type { ContentBundle } from '@ronnage/content-schema';
import { mobKey, playerKey } from '@ronnage/protocol';
import {
  autoAttackTargetOf,
  castingOf,
  COMBAT_COMMANDS,
  createSimulation,
  Dead,
  type EntityId,
  findPlayerEntity,
  GAME_MODULES,
  GM_COMMANDS,
  Health,
  hpPercent,
  isDormant,
  isMoving,
  isSitting,
  Level,
  MOVEMENT_COMMANDS,
  Position,
  PRESENCE_COMMANDS,
  REST_COMMANDS,
  type Simulation,
  SKILLS_COMMANDS,
  SPAWN_COMMANDS,
  Target,
  VITALS_COMMANDS,
} from '@ronnage/sim';
import { describe, expect, it } from 'vitest';
import { castProjectionOf } from '../src/rooms/skill-messages';
import { ZoneProjection } from '../src/rooms/zone-projection';
import { type MobState, type PlayerState, ZoneState } from '../src/rooms/zone-state';
import { TEST_CLASS } from './fixtures';
import { CLASS_SKILLS, SKILL } from './support-skills';
import {
  TRACE_CONTENT,
  TRACE_ZONE_ID,
  withBrute,
  withChanter,
  withPreyAt,
} from './support-trace-world';

/** Creatures that cast, strike, die, come back, stroll and fall asleep as soon as nobody is within 20 m. */
const CONTENT = ((content: ContentBundle): ContentBundle => ({
  ...content,
  classes: { [TEST_CLASS.id]: { ...content.classes[TEST_CLASS.id]!, skills: CLASS_SKILLS } },
  balance: {
    ...content.balance,
    ai: {
      ...content.balance.ai,
      wander_radius_m: 3,
      dormancy: { radius_m: 20, think_interval_ms: 500 },
    },
  },
}))(
  [
    { x: 24, z: 80 },
    { x: 80, z: 20 },
    { x: 85, z: 85 },
  ].reduce((content, at) => withPreyAt(content, at), withChanter(withBrute(TRACE_CONTENT))),
);

type Last = Record<string, unknown>;
const newState = () =>
  new ZoneState({ zoneId: TRACE_ZONE_ID, tick: 0, playerCount: 0, characterCount: 0 });

/** The plain projection: asks the sim for every value of everybody and assigns what is not the value of last time. */
class FullProjection {
  readonly players = new Map<EntityId, { state: PlayerState; last: Last }>();
  readonly mobs = new Map<EntityId, { state: MobState; last: Last }>();

  constructor(private readonly sim: Simulation) {}

  add(entity: EntityId, state: PlayerState | MobState, at: Position, isMob: boolean): void {
    const { hpPct, dead, level } = state;
    const { x, z, heading } = at;
    const last = { x, z, heading, moving: false, hpPct, dead, casting: '', castMs: 0, targetId: 0 };
    if (isMob) this.mobs.set(entity, { state: state as MobState, last });
    else {
      const more = { ...last, level, sitting: false };
      this.players.set(entity, { state: state as PlayerState, last: more });
    }
  }

  private body(entity: EntityId, last: Last): Last {
    const { world } = this.sim;
    const position = world.get(entity, Position);
    if (!position) return {};
    const health = world.get(entity, Health);
    const dead = world.has(entity, Dead);
    const { x, z, heading } = position;
    const pct = health ? hpPercent(health.hp, health.maxHp) : last.hpPct;
    return { x, z, heading, moving: isMoving(world, entity), hpPct: dead ? 0 : pct, dead };
  }

  private write(state: PlayerState | MobState, last: Last, now: Last): void {
    for (const [field, value] of Object.entries(now)) {
      if (last[field] !== value) (state as unknown as Last)[field] = last[field] = value;
    }
  }

  project(): number {
    const { world } = this.sim;
    for (const [entity, { state, last }] of this.players) {
      this.write(state, last, {
        ...this.body(entity, last),
        level: world.get(entity, Level)?.level ?? last.level,
        sitting: isSitting(world, entity),
        ...castProjectionOf(castingOf(world, entity)),
        targetId: world.get(entity, Target)?.entity ?? 0,
      });
    }
    for (const [entity, { state, last }] of this.mobs) {
      this.write(state, last, {
        ...this.body(entity, last),
        targetId: autoAttackTargetOf(world, entity) ?? 0,
        ...castProjectionOf(castingOf(world, entity)),
      });
    }
    return [...this.mobs.values()].filter(({ last }) => last.dead !== true).length;
  }
}

/** What a client that sees everybody would get of a state after every tick. */
function wireOf(state: ZoneState) {
  const encoder = new Encoder(state);
  const view = new StateView();
  return {
    view,
    patch(): string {
      const it = { offset: 0 };
      const shared = Buffer.from(encoder.encode(it)).toString('hex');
      const own = Buffer.from(encoder.encodeView(view, it.offset, it)).toString('hex');
      encoder.discardChanges();
      return `${shared} ${own}`;
    },
  };
}

function randomFight(seed: number, ticks: number) {
  const sim = createSimulation({ modules: GAME_MODULES, content: CONTENT, seed, tickMs: 100 });
  const quickState = newState();
  const fullState = newState();
  const quick = new ZoneProjection(sim.world, CONTENT, quickState);
  // The entries of the full one are made by the same code; what is compared is what happens to them afterwards.
  const maker = new ZoneProjection(sim.world, CONTENT, fullState);
  const full = new FullProjection(sim);
  const wires = [wireOf(quickState), wireOf(fullState)] as const;
  const seen = { cast: 0, slept: 0, died: 0, sat: 0, left: 0, respawned: 0, moved: 0 };

  sim.bus.on('presence.player_entered', (event) => {
    const extras = { appearance: '', bot: event.name === 'P0', level: 1 };
    quick.playerEntered(event, extras);
    maker.playerEntered(event, extras);
    const state = fullState.players.get(playerKey(event.entity))!;
    full.add(event.entity, state, event, false);
    wires[0].view.add(quick.entryOf(event.entity)!);
    wires[1].view.add(state);
  });
  sim.bus.on('presence.player_left', ({ entity }) => {
    quick.playerLeft(entity);
    maker.playerLeft(entity);
    full.players.delete(entity);
    seen.left++;
  });
  sim.bus.on('spawn.mob_spawned', (event) => {
    expect(quick.mobSpawned(event)).toBe(true);
    maker.mobSpawned(event);
    const state = fullState.mobs.get(mobKey(event.entity))!;
    full.add(event.entity, state, event, true);
    wires[0].view.add(quick.entryOf(event.entity)!);
    wires[1].view.add(state);
  });
  sim.bus.on('spawn.mob_removed', ({ entity }) => {
    quick.mobRemoved(entity);
    maker.mobRemoved(entity);
    full.mobs.delete(entity);
  });
  sim.bus.on('skills.cast_started', () => void seen.cast++);
  sim.bus.on('vitals.died', () => void seen.died++);
  sim.bus.on('vitals.respawned', () => void seen.respawned++);

  let state = seed;
  const random = () => (state = (Math.imul(state, 1103515245) + 12345) >>> 0) / 2 ** 32;
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
  const names = ['P0', 'P1', 'P2', 'P3'];
  const join = (name: string) =>
    sim.enqueue({
      type: PRESENCE_COMMANDS.spawn,
      actor: null,
      payload: {
        characterId: name,
        name,
        classId: TEST_CLASS.id,
        zoneId: TRACE_ZONE_ID,
        position: { x: 20 + random() * 60, z: 45 + random() * 40, heading: 0 },
        progress: { level: 1 + Math.floor(random() * 6), xp: 0, sp: 0 },
      },
    });
  sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: TRACE_ZONE_ID } });
  names.forEach(join);

  for (let tick = 1; tick <= ticks; tick++) {
    for (const name of names) {
      if (random() > 0.12) continue;
      const actor = findPlayerEntity(sim.world, name);
      if (actor === undefined || actor === null) {
        join(name);
        continue;
      }
      const at = sim.world.get(actor, Position)!;
      const near = [...full.mobs.keys(), ...full.players.keys()].filter((entity) => {
        const there = sim.world.get(entity, Position);
        return there && Math.hypot(there.x - at.x, there.z - at.z) < 25;
      });
      const entityId = pick(near);
      const say = (type: string, payload: unknown) => sim.enqueue({ type, actor, payload });
      const orders: (() => void)[] = [
        () => say(COMBAT_COMMANDS.attack, { entityId, seq: tick }),
        () => say(COMBAT_COMMANDS.attack, { entityId, seq: tick }),
        () => say(COMBAT_COMMANDS.target, { entityId: random() < 0.3 ? null : entityId }),
        () => say(SKILLS_COMMANDS.use, { skillId: SKILL.bolt, targetId: entityId, seq: tick }),
        () => say(SKILLS_COMMANDS.use, { skillId: pick(CLASS_SKILLS), targetId: entityId }),
        () =>
          say(MOVEMENT_COMMANDS.moveTo, { x: random() * 100, z: 40 + random() * 60, seq: tick }),
        () => say(MOVEMENT_COMMANDS.steer, { angle: Math.floor(random() * 65536), seq: tick }),
        () => say(MOVEMENT_COMMANDS.stop, { seq: tick }),
        () => say(REST_COMMANDS.sit, { sit: random() < 0.8 }),
        () => say(VITALS_COMMANDS.respawn, {}),
        () => say(VITALS_COMMANDS.respawn, {}),
        () =>
          random() < 0.2 &&
          sim.enqueue({
            type: PRESENCE_COMMANDS.despawn,
            actor: null,
            payload: { characterId: name, reason: 'leave' },
          }),
        () =>
          random() < 0.2 &&
          sim.enqueue({
            type: GM_COMMANDS.teleport,
            actor: null,
            payload: { entity: actor, x: random() * 100, z: 45 + random() * 50 },
          }),
      ];
      pick(orders)();
    }
    sim.step();
    quick.projectPlayers();
    const alive = quick.projectMobs();
    expect(alive, `living creatures in tick ${tick}`).toBe(full.project());
    expect(wires[0].patch(), `patch of tick ${tick}`).toBe(wires[1].patch());
    for (const entity of full.mobs.keys()) if (isDormant(sim.world, entity)) seen.slept++;
    for (const { last } of full.players.values()) {
      if (last.sitting === true) seen.sat++;
      if (last.moving === true) seen.moved++;
    }
  }
  return { quick, quickState, fullState, seen };
}

describe('projection of the zone', () => {
  it.each([1, 7, 42, 1234])('writes what a full one writes, seed %i', (seed) => {
    const { quickState, fullState, seen } = randomFight(seed, 1500);
    expect(quickState.toJSON()).toEqual(fullState.toJSON());
    expect(quickState.characterCount).toBe(quickState.players.size);
    // The fight had something of everything.
    expect(seen.cast).toBeGreaterThan(5);
    expect(seen.died).toBeGreaterThan(5);
    expect(seen.slept).toBeGreaterThan(100);
    expect(seen.sat).toBeGreaterThan(10);
    expect(seen.moved).toBeGreaterThan(100);
    expect(seen.left).toBeGreaterThan(0);
    expect(seen.respawned).toBeGreaterThan(0);
  });

  it('finds the entry of whoever is in the zone and of nobody else, and knows no foreign creature', () => {
    const { quick, quickState } = randomFight(3, 50);
    for (const [key, state] of [...quickState.players, ...quickState.mobs]) {
      expect(quick.entryOf(Number(key))).toBe(state);
    }
    expect(quick.entryOf(999_999)).toBeUndefined();
    const nobody = { entity: 5, templateId: 'mob.nobody', x: 0, z: 0, heading: 0 };
    expect(quick.mobSpawned(nobody as Parameters<typeof quick.mobSpawned>[0])).toBe(false);
    expect(quick.entryOf(5) === quickState.mobs.get(mobKey(5))).toBe(true);
  });
});
