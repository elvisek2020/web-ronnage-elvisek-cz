/**
 * M6.2 (docs/milestones/M6.2.md §6.3–§6.5, ADR 0040): `travel` scenarios on the world test fixture
 * (seed 42, ManualClock ticks of 100 ms). Never uses real game content.
 */
import { describe, expect, it } from 'vitest';
import type { Command, EmittedEvent, EntityId, Simulation } from '../../core';
import {
  TEST_WORLD_RULES,
  WORLD_TEST_SPAWN,
  contextOf,
  createTestMap,
  createTestSimulation,
  createWorldTestContent,
  createWorldTestSimulation,
  eventLog,
  runTicks,
  spawnWorldPlayer,
  TEST_PORTAL_DOWN,
  TEST_PORTAL_UP,
  withTestPortals,
  WORLD_TEST_MODULES,
  WORLD_TEST_ZONE_ID,
} from '../../testing';
import { COMBAT_COMMANDS } from '../combat';
import { DISCOVERY_COMMANDS } from '../discovery';
import { GM_COMMANDS } from '../gm';
import { Player } from '../presence';
import { MOVEMENT_COMMANDS } from '../movement';
import { isSitting, REST_COMMANDS } from '../rest';
import { isWalkable, navGridFor, Position } from '../spatial';
import { Mob } from '../spawn';
import { applyDamage, markInCombat, VITALS_COMMANDS } from '../vitals';
import {
  isTravelling,
  LastDeath,
  registerPortalGate,
  TRAVEL_COMMANDS,
  TRAVEL_ERRORS,
  TRAVEL_JUMP_ERRORS,
  TravelChannel,
  TravelCooldown,
  travelStateOf,
} from './index';

const CHANNEL_TICKS = TEST_WORLD_RULES.waystone_channel_s * 10;

const cmd = (type: string, actor: EntityId | null, payload: unknown): Command => ({
  type,
  actor,
  payload,
});
const travel = (actor: EntityId | null, to: unknown): Command =>
  cmd(TRAVEL_COMMANDS.start, actor, { to });

function run(sim: Simulation, command: Command) {
  sim.enqueue(command);
  const report = sim.step();
  return { result: report.commands[0]?.result, events: report.events };
}

function ofType<K extends EmittedEvent['type']>(events: readonly EmittedEvent[], type: K) {
  return events.filter((e): e is Extract<EmittedEvent, { type: K }> => e.type === type);
}

/** A hero standing at the home stone that knows `east` and `south`. */
function heroAtHome(sim: Simulation, characterId = 'char-a'): EntityId {
  const hero = spawnWorldPlayer(sim, characterId, { x: 21, z: 21 });
  sim.enqueue(
    cmd(DISCOVERY_COMMANDS.restore, null, {
      entity: hero,
      waystones: ['east', 'south'],
      landmarks: [],
    }),
  );
  sim.step();
  return hero;
}

const dist = (a: { x: number; z: number }, b: { x: number; z: number }) =>
  Math.sqrt((a.x - b.x) ** 2 + (a.z - b.z) ** 2);

describe('travel.start: checks in order', () => {
  it('refuses a missing actor, a bad payload and a disabled world', () => {
    const sim = createWorldTestSimulation();
    const hero = heroAtHome(sim);
    expect(run(sim, travel(null, 'east')).result).toEqual({ ok: false, reason: 'invalid_actor' });
    expect(run(sim, travel(9999, 'east')).result).toEqual({ ok: false, reason: 'invalid_actor' });
    expect(run(sim, travel(hero, 'East!')).result).toEqual({
      ok: false,
      reason: 'invalid_payload',
    });
    expect(run(sim, cmd(TRAVEL_COMMANDS.start, hero, { to: 'east', seq: 1 })).result).toEqual({
      ok: false,
      reason: 'invalid_payload',
    });
    const off = createWorldTestSimulation({ world: null });
    const other = spawnWorldPlayer(off, 'char-b', { x: 21, z: 21 });
    expect(run(off, travel(other, 'east')).result).toEqual({ ok: false, reason: 'disabled' });
  });

  it('refuses unknown, dead, sitting, busy, in combat and cooldown in that order', () => {
    const sim = createWorldTestSimulation();
    const hero = heroAtHome(sim);
    expect(run(sim, travel(hero, 'atlantis')).result).toEqual({ ok: false, reason: 'unknown' });

    expect(run(sim, cmd(REST_COMMANDS.sit, hero, { sit: true })).result).toEqual({ ok: true });
    expect(run(sim, travel(hero, 'east')).result).toEqual({ ok: false, reason: 'sitting' });
    run(sim, cmd(REST_COMMANDS.sit, hero, { sit: false }));

    expect(run(sim, travel(hero, 'east')).result).toEqual({ ok: true });
    expect(run(sim, travel(hero, 'south')).result).toEqual({ ok: false, reason: 'busy' });
    run(sim, cmd(TRAVEL_COMMANDS.cancel, null, { entity: hero }));

    markInCombat(contextOf(sim), hero);
    expect(run(sim, travel(hero, 'east')).result).toEqual({ ok: false, reason: 'in_combat' });
    runTicks(sim, sim.content.balance.regen.out_of_combat_s * 10);
    expect(run(sim, travel(hero, 'east')).result).toEqual({ ok: true });
    runTicks(sim, CHANNEL_TICKS);
    expect(isTravelling(sim.world, hero)).toBe(false);
    // Back at a stone (east), the jump's cooldown refuses the next one.
    expect(run(sim, travel(hero, 'home')).result).toEqual({ ok: false, reason: 'cooldown' });

    applyDamage(contextOf(sim), hero, 100_000, null);
    expect(run(sim, travel(hero, 'home')).result).toEqual({ ok: false, reason: 'dead' });
  });

  it('refuses away from a stone, an undiscovered target and the stone it stands at', () => {
    const sim = createWorldTestSimulation();
    const hero = spawnWorldPlayer(sim, 'char-a', { x: 21, z: 21 });
    expect(run(sim, travel(hero, 'east')).result).toEqual({ ok: false, reason: 'not_discovered' });
    expect(run(sim, travel(hero, 'home')).result).toEqual({ ok: false, reason: 'same' });
    sim.world.add(hero, Position, { x: 20, z: 25.5, heading: 0 }); // 5.5 m from home
    expect(run(sim, travel(hero, 'east')).result).toEqual({ ok: false, reason: 'not_at_waystone' });
    // A stone the character does not know does not count as "standing at a stone".
    sim.world.add(hero, Position, { x: 150, z: 22, heading: 0 });
    expect(run(sim, travel(hero, 'home')).result).toEqual({ ok: false, reason: 'not_at_waystone' });
  });

  it('the error codes are the TRAVEL_ERRORS contract', () => {
    expect(Object.keys(TRAVEL_ERRORS)).toEqual([
      'invalid_actor',
      'invalid_payload',
      'disabled',
      'unknown',
      'dead',
      'sitting',
      'busy',
      'in_combat',
      'cooldown',
      'not_at_waystone',
      'not_discovered',
      'same',
      'not_at_portal',
      'locked',
    ]);
  });
});

describe('travel: channel and arrival', () => {
  it('a 4 s channel lands on a walkable cell of the 2–4 m ring and starts the cooldown', () => {
    const sim = createWorldTestSimulation();
    const hero = heroAtHome(sim);
    sim.enqueue(cmd(MOVEMENT_COMMANDS.moveTo, hero, { x: 30, z: 21 }));
    sim.step();
    const started = run(sim, travel(hero, 'east'));
    expect(started.result).toEqual({ ok: true });
    // The path stopped (halted) before the channel began; the stop did not interrupt it.
    expect(ofType(started.events, 'movement.stopped')[0]?.payload.reason).toBe('halted');
    const startedAt = sim.clock.nowMs;
    expect(ofType(started.events, 'travel.started').map((e) => e.payload)).toEqual([
      { entity: hero, from: 'home', to: 'east', castMs: 4000, endsAtMs: startedAt + 4000 },
    ]);
    expect(travelStateOf(sim.world, hero, startedAt + 1000)).toEqual({
      to: 'east',
      castMs: 4000,
      remainingMs: 3000,
      cooldownMs: 0,
    });
    const events = eventLog(runTicks(sim, CHANNEL_TICKS));
    const teleported = ofType(events, 'movement.teleported');
    expect(teleported).toHaveLength(1);
    expect(teleported[0]?.payload.reason).toBe('travel');
    const ended = ofType(events, 'travel.ended');
    expect(ended.map((e) => e.payload)).toEqual([
      { entity: hero, to: 'east', reason: 'arrived', cooldownUntilMs: startedAt + 4000 + 60_000 },
    ]);
    // ended after teleported, in the same tick
    expect(events.indexOf(ended[0] as EmittedEvent)).toBeGreaterThan(
      events.indexOf(teleported[0] as EmittedEvent),
    );
    const at = sim.world.require(hero, Position);
    const d = dist(at, { x: 150, z: 20 });
    expect(d).toBeGreaterThanOrEqual(2 - 1e-9);
    expect(d).toBeLessThanOrEqual(4 + 1e-9);
    expect(sim.world.get(hero, TravelCooldown)?.untilMs).toBe(startedAt + 64_000);
    expect(travelStateOf(sim.world, hero, sim.clock.nowMs).cooldownMs).toBe(60_000);
  });

  it('after the cooldown the character may travel again (back home)', () => {
    const sim = createWorldTestSimulation();
    const hero = heroAtHome(sim);
    run(sim, travel(hero, 'east'));
    runTicks(sim, CHANNEL_TICKS);
    runTicks(sim, 600);
    expect(run(sim, travel(hero, 'home')).result).toEqual({ ok: true });
    runTicks(sim, CHANNEL_TICKS);
    expect(dist(sim.world.require(hero, Position), { x: 20, z: 20 })).toBeLessThanOrEqual(4);
  });

  it('a 0 s channel completes in the same tick', () => {
    const sim = createWorldTestSimulation({
      world: { ...TEST_WORLD_RULES, waystone_channel_s: 0 },
    });
    const hero = heroAtHome(sim);
    const { events } = run(sim, travel(hero, 'south'));
    expect(ofType(events, 'travel.ended')[0]?.payload.reason).toBe('arrived');
    expect(dist(sim.world.require(hero, Position), { x: 20, z: 150 })).toBeLessThanOrEqual(4);
  });

  it('the landing ring skips blocked cells and is deterministic per entity', () => {
    // 200 x 200 m map: around the `east` stone (150, 20) the south half of the ring is blocked.
    const rows = Array.from({ length: 400 }, (_, row) =>
      Array.from({ length: 400 }, (_, col) => {
        const x = (col + 0.5) / 2;
        const z = (row + 0.5) / 2;
        const d = Math.sqrt((x - 150) ** 2 + (z - 20) ** 2);
        if (d < 0.6) return '#'; // the stone itself
        if (d < 5 && z > 20.5) return '#';
        return '.';
      }).join(''),
    );
    const map = createTestMap('map.test_world_ring', rows);
    const landings: { x: number; z: number }[] = [];
    for (let i = 0; i < 2; i++) {
      const sim = createWorldTestSimulation({ map });
      const hero = heroAtHome(sim);
      run(sim, travel(hero, 'east'));
      runTicks(sim, CHANNEL_TICKS);
      const at = sim.world.require(hero, Position);
      const grid = navGridFor(sim.content, 'zone.test_world');
      expect(isWalkable(grid, at.x, at.z)).toBe(true);
      expect(at.z).toBeLessThanOrEqual(20.5);
      const d = dist(at, { x: 150, z: 20 });
      expect(d).toBeGreaterThanOrEqual(2 - 1e-9);
      expect(d).toBeLessThanOrEqual(4 + 1e-9);
      landings.push({ x: at.x, z: at.z });
    }
    expect(landings[1]).toEqual(landings[0]);
  });
});

describe('travel: interrupts', () => {
  function channelling(): { sim: Simulation; hero: EntityId } {
    const sim = createWorldTestSimulation();
    const hero = heroAtHome(sim);
    expect(run(sim, travel(hero, 'east')).result).toEqual({ ok: true });
    return { sim, hero };
  }

  function expectEnded(events: readonly EmittedEvent[], hero: EntityId, reason: string): void {
    expect(ofType(events, 'travel.ended').map((e) => e.payload)).toEqual([
      { entity: hero, to: 'east', reason, cooldownUntilMs: 0 },
    ]);
  }

  it('an own move_to, steer or stop ends it with moved (no cooldown)', () => {
    for (const command of [
      (hero: EntityId) => cmd(MOVEMENT_COMMANDS.moveTo, hero, { x: 30, z: 25 }),
      (hero: EntityId) => cmd(MOVEMENT_COMMANDS.steer, hero, { angle: 16384, seq: 7 }),
      (hero: EntityId) => cmd(MOVEMENT_COMMANDS.stop, hero, {}),
    ]) {
      const { sim, hero } = channelling();
      const { events } = run(sim, command(hero));
      expectEnded(events, hero, 'moved');
      expect(sim.world.has(hero, TravelChannel)).toBe(false);
      expect(sim.world.has(hero, TravelCooldown)).toBe(false);
      runTicks(sim, CHANNEL_TICKS);
      expect(dist(sim.world.require(hero, Position), { x: 150, z: 20 })).toBeGreaterThan(50);
    }
  });

  it('sitting down ends it with sat; travel.cancel with cancelled; a GM teleport with cancelled', () => {
    {
      const { sim, hero } = channelling();
      expectEnded(run(sim, cmd(REST_COMMANDS.sit, hero, { sit: true })).events, hero, 'sat');
    }
    {
      const { sim, hero } = channelling();
      expectEnded(
        run(sim, cmd(TRAVEL_COMMANDS.cancel, null, { entity: hero })).events,
        hero,
        'cancelled',
      );
      expect(run(sim, cmd(TRAVEL_COMMANDS.cancel, hero, { entity: hero })).result).toEqual({
        ok: false,
        reason: 'forbidden',
      });
      expect(run(sim, cmd(TRAVEL_COMMANDS.cancel, null, { entity: hero })).result).toEqual({
        ok: true,
      });
    }
    {
      const { sim, hero } = channelling();
      expectEnded(
        run(sim, cmd(GM_COMMANDS.teleport, null, { entity: hero, x: 50, z: 50 })).events,
        hero,
        'cancelled',
      );
    }
  });

  it('damage ends it with attacked; death with died', () => {
    {
      const { sim, hero } = channelling();
      applyDamage(contextOf(sim), hero, 1, null);
      expectEnded(sim.step().events, hero, 'attacked');
    }
    {
      const { sim, hero } = channelling();
      applyDamage(contextOf(sim), hero, 100_000, null);
      // vitals.damaged comes first (attacked); died finds no channel any more.
      expectEnded(sim.step().events, hero, 'attacked');
      expect(sim.world.get(hero, LastDeath)).toEqual({ x: 21, z: 21 });
    }
  });

  it('an own attack ends it with action; a mob swing (even a miss) with attacked', () => {
    const sim = createWorldTestSimulation({ mobAt: { x: 30, z: 21 } });
    sim.enqueue(cmd('spawn.populate', null, { zoneId: 'zone.test_world' }));
    const hero = heroAtHome(sim);
    const mob = sim.world.query(Mob)[0] as EntityId;
    expect(run(sim, travel(hero, 'east')).result).toEqual({ ok: true });
    const { events } = run(sim, cmd(COMBAT_COMMANDS.attack, hero, { entityId: mob }));
    expectEnded(events, hero, 'action');
  });
});

describe('travel.jump (M4.17, staff)', () => {
  const jump = (entity: EntityId, to: unknown, actor: EntityId | null = null): Command =>
    cmd(TRAVEL_COMMANDS.jump, actor, { entity, to });

  it('checks in the order of TRAVEL_JUMP_ERRORS', () => {
    const sim = createWorldTestSimulation();
    const hero = heroAtHome(sim);
    const reason = (command: Command) => {
      const { result } = run(sim, command);
      return result?.ok === false ? result.reason : 'ok';
    };
    expect(reason(jump(hero, 'east', hero))).toBe('forbidden');
    expect(reason(jump(hero, 'East!'))).toBe('invalid_payload');
    expect(reason(jump(9999, 'east'))).toBe('not_found');
    expect(reason(jump(hero, 'atlantis'))).toBe('unknown');
    applyDamage(contextOf(sim), hero, 100_000, null);
    expect(reason(jump(hero, 'east'))).toBe('dead');
    const off = createWorldTestSimulation({ world: null });
    const other = spawnWorldPlayer(off, 'char-b', { x: 21, z: 21 });
    expect(run(off, jump(other, 'east')).result).toEqual({ ok: false, reason: 'disabled' });
    expect(Object.keys(TRAVEL_JUMP_ERRORS)).toEqual([
      'forbidden',
      'invalid_payload',
      'not_found',
      'disabled',
      'unknown',
      'dead',
      'blocked',
    ]);
  });

  it('lands beside an undiscovered stone from anywhere, in combat, without a cooldown', () => {
    const sim = createWorldTestSimulation();
    const hero = spawnWorldPlayer(sim, 'char-a', { x: 60, z: 60 });
    markInCombat(contextOf(sim), hero);
    for (const to of ['east', 'south', 'east']) {
      const { result, events } = run(sim, jump(hero, to));
      expect(result).toEqual({ ok: true });
      const stone = sim.content.zones['zone.test_world']?.waystones?.find((s) => s.id === to);
      const at = sim.world.require(hero, Position);
      const metres = dist(at, stone ?? { x: 0, z: 0 });
      expect(metres).toBeGreaterThan(1.4);
      expect(metres).toBeLessThan(4.6);
      expect(isWalkable(navGridFor(sim.content, 'zone.test_world'), at.x, at.z)).toBe(true);
      expect(ofType(events, 'movement.teleported')[0]?.payload.reason).toBe('jump');
      expect(ofType(events, 'travel.ended')).toEqual([]);
    }
    expect(sim.world.has(hero, TravelCooldown)).toBe(false);
  });

  it('ends an own channel, a walk and sitting, and leaves a running cooldown alone', () => {
    const sim = createWorldTestSimulation();
    const hero = heroAtHome(sim);
    run(sim, travel(hero, 'south'));
    const ended = run(sim, jump(hero, 'east')).events;
    expect(ofType(ended, 'travel.ended').map((e) => e.payload.reason)).toEqual(['cancelled']);
    expect(isTravelling(sim.world, hero)).toBe(false);

    const walk = run(sim, cmd(MOVEMENT_COMMANDS.moveTo, hero, { x: 150, z: 30 }));
    expect(walk.result).toEqual({ ok: true });
    expect(ofType(run(sim, jump(hero, 'home')).events, 'movement.stopped')).toHaveLength(1);
    const landed = { ...sim.world.require(hero, Position) };
    runTicks(sim, 5);
    expect(sim.world.require(hero, Position)).toEqual(landed);

    run(sim, cmd(REST_COMMANDS.sit, hero, { sit: true }));
    expect(run(sim, jump(hero, 'east')).result).toEqual({ ok: true });
    expect(isSitting(sim.world, hero)).toBe(false);

    sim.world.add(hero, TravelCooldown, { untilMs: 1e9 });
    expect(run(sim, jump(hero, 'home')).result).toEqual({ ok: true });
    expect(sim.world.get(hero, TravelCooldown)).toEqual({ untilMs: 1e9 });
  });
});

describe('travel: respawn points', () => {
  function die(sim: Simulation, hero: EntityId, at: { x: number; z: number }) {
    sim.world.add(hero, Position, { x: at.x, z: at.z, heading: 0 });
    applyDamage(contextOf(sim), hero, 100_000, null);
    sim.step();
    return run(sim, cmd(VITALS_COMMANDS.respawn, hero, {}));
  }

  it('respawns at the nearest respawn point whose stone is discovered', () => {
    const sim = createWorldTestSimulation();
    const hero = heroAtHome(sim); // knows east
    const { result, events } = die(sim, hero, { x: 160, z: 60 });
    expect(result).toEqual({ ok: true });
    const point = ofType(events, 'travel.respawn_point').map((e) => e.payload);
    expect(point).toEqual([{ entity: hero, pointId: 'east', x: 150, z: 30 }]);
    expect(ofType(events, 'movement.teleported')[0]?.payload.reason).toBe('respawn');
    expect(sim.world.require(hero, Position)).toMatchObject({ x: 150, z: 30 });
    expect(sim.world.has(hero, LastDeath)).toBe(false);
  });

  it('an undiscovered settlement is never chosen: back to the default home point', () => {
    const sim = createWorldTestSimulation();
    const hero = spawnWorldPlayer(sim, 'char-a', { x: 21, z: 21 });
    const { events } = die(sim, hero, { x: 160, z: 60 });
    expect(ofType(events, 'travel.respawn_point').map((e) => e.payload.pointId)).toEqual(['home']);
    expect(sim.world.require(hero, Position)).toMatchObject({ x: 20, z: 30 });
  });

  it('without respawn points the zone spawn stays (M3 behaviour)', () => {
    const sim = createWorldTestSimulation({ respawnPoints: false });
    const hero = heroAtHome(sim);
    const { events } = die(sim, hero, { x: 160, z: 60 });
    expect(ofType(events, 'travel.respawn_point')).toEqual([]);
    expect(sim.world.require(hero, Position)).toMatchObject(WORLD_TEST_SPAWN);
  });
});

describe('R2.4: portals', () => {
  const LOW = { x: 60, z: 60 };
  const HIGH = { x: 120, z: 120 };
  const CHANNEL = 1000;
  const through = (actor: EntityId | null, portalId: unknown): Command =>
    cmd(TRAVEL_COMMANDS.portal, actor, { portalId });
  /** Only a quest `open` opens the way up; no waystone travel at all (`balance.world`). */
  function portalWorld() {
    const content = createWorldTestContent({ world: null });
    const sim = createTestSimulation({
      modules: WORLD_TEST_MODULES,
      content: withTestPortals(content, WORLD_TEST_ZONE_ID, LOW, HIGH),
    });
    const open = new Set<EntityId>();
    registerPortalGate(sim.world, (_ctx, entity) => open.has(entity));
    return { sim, open };
  }
  const reasonOf = (sim: Simulation, command: Command) => {
    const result = run(sim, command).result!;
    return result.ok ? 'ok' : result.reason;
  };

  it('asks in the order of the stones, for the place and last for the quest', () => {
    const { sim, open } = portalWorld();
    const hero = spawnWorldPlayer(sim, 'char-a', LOW);
    expect(reasonOf(sim, through(null, TEST_PORTAL_UP))).toBe('invalid_actor');
    expect(reasonOf(sim, through(hero, 'Up!'))).toBe('invalid_payload');
    expect(reasonOf(sim, through(hero, 'nowhere'))).toBe('unknown');
    run(sim, cmd(REST_COMMANDS.sit, hero, { sit: true }));
    expect(reasonOf(sim, through(hero, TEST_PORTAL_UP))).toBe('sitting');
    run(sim, cmd(REST_COMMANDS.sit, hero, { sit: false }));
    markInCombat(contextOf(sim), hero);
    expect(reasonOf(sim, through(hero, TEST_PORTAL_UP))).toBe('in_combat');
    runTicks(sim, 100);
    sim.world.add(hero, Position, { x: LOW.x + 3.1, z: LOW.z, heading: 0 });
    expect(reasonOf(sim, through(hero, TEST_PORTAL_UP))).toBe('not_at_portal');
    sim.world.add(hero, Position, { ...LOW, heading: 0 });
    expect(reasonOf(sim, through(hero, TEST_PORTAL_UP))).toBe('locked');
    open.add(hero);
    expect(reasonOf(sim, through(hero, TEST_PORTAL_UP))).toBe('ok');
    expect(reasonOf(sim, through(hero, TEST_PORTAL_UP))).toBe('busy');
    applyDamage(contextOf(sim), hero, 100_000, null);
    expect(reasonOf(sim, through(hero, TEST_PORTAL_UP))).toBe('dead');
  });

  it('lead there and back without a cooldown, the way down asks for nothing', () => {
    const { sim, open } = portalWorld();
    const hero = spawnWorldPlayer(sim, 'char-a', LOW);
    open.add(hero);
    const started = run(sim, through(hero, TEST_PORTAL_UP));
    const trip = { entity: hero, to: TEST_PORTAL_UP, portal: true };
    const { nowMs } = sim.clock;
    expect(ofType(started.events, 'travel.started')[0]?.payload).toEqual({
      ...trip,
      from: TEST_PORTAL_UP,
      castMs: CHANNEL,
      endsAtMs: nowMs + CHANNEL,
    });
    expect(travelStateOf(sim.world, hero, nowMs)).toEqual({
      to: TEST_PORTAL_UP,
      portal: true,
      castMs: CHANNEL,
      remainingMs: CHANNEL,
      cooldownMs: 0,
    });
    const events = eventLog(runTicks(sim, CHANNEL / 100));
    expect(ofType(events, 'movement.teleported')[0]?.payload).toMatchObject({
      x: HIGH.x + 2,
      z: HIGH.z,
      reason: 'jump',
    });
    expect(ofType(events, 'travel.ended')[0]?.payload).toEqual({
      ...trip,
      reason: 'arrived',
      cooldownUntilMs: 0,
    });
    expect(sim.world.has(hero, TravelCooldown)).toBe(false);
    open.clear();
    expect(reasonOf(sim, through(hero, TEST_PORTAL_DOWN))).toBe('ok');
    runTicks(sim, CHANNEL / 100);
    expect(dist(sim.world.require(hero, Position), LOW)).toBeCloseTo(2);
  });

  it('are broken by what breaks a journey between stones', () => {
    const { sim } = portalWorld();
    const hero = spawnWorldPlayer(sim, 'char-a', HIGH);
    run(sim, through(hero, TEST_PORTAL_DOWN));
    const moved = run(sim, cmd(MOVEMENT_COMMANDS.moveTo, hero, { x: HIGH.x + 5, z: HIGH.z }));
    expect(ofType(moved.events, 'travel.ended')[0]?.payload).toEqual({
      entity: hero,
      to: TEST_PORTAL_DOWN,
      portal: true,
      reason: 'moved',
      cooldownUntilMs: 0,
    });
    runTicks(sim, 30);
    expect(dist(sim.world.require(hero, Position), HIGH)).toBeLessThan(10);
  });

  it('a bot of the server has no business behind any of them', () => {
    const { sim, open } = portalWorld();
    const bot = spawnWorldPlayer(sim, 'char-b', HIGH);
    sim.world.add(bot, Player, { ...sim.world.require(bot, Player), bot: true });
    open.add(bot);
    expect(reasonOf(sim, through(bot, TEST_PORTAL_DOWN))).toBe('locked');
  });
});
