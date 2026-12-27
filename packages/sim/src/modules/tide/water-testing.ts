/** Scenes of the tests of this module: 100 × 100 m of sea bottom, a gully at x 45–55, shoals at x 25–75, everything open; people who run. */
import type { ContentBundle, ZoneTide } from '@ronnage/content-schema';
import type { EmittedEvent, EntityId, Simulation, TickReport } from '../../core';
import {
  createTestClass,
  createTestContent,
  createTestMap,
  createTestSimulation,
  createTestZone,
  TEST_TIDE,
  withTestTide,
} from '../../testing';
import { LOCOMOTION_COMMANDS } from '../locomotion';
import { MovePath, MOVEMENT_COMMANDS, speedFactorOf } from '../movement';
import { findPlayerEntity, PRESENCE_COMMANDS } from '../presence';
import { GAME_MODULES } from '../registry';
import { Position } from '../spatial';

export const ZONE = 'zone.shoals';
const RUN_FACTOR = 1.8;

/** A blink (s): what a test does not want to wait for. */
const NOW = 0.001;
/** The test tide with other lengths of its parts; left out ones are over at once. */
export const tideOf = (phases_s: Partial<ZoneTide['phases_s']>): ZoneTide => ({
  ...TEST_TIDE,
  warning_s: Math.min(TEST_TIDE.warning_s, (phases_s.ebb ?? NOW) / 2),
  phases_s: { ebb: NOW, rising: NOW, flood: NOW, falling: NOW, ...phases_s },
});
/** High water from the first tick on. */
export const FLOOD = tideOf({ flood: 7200 });

export function waterContent(tide: ZoneTide | null = FLOOD): ContentBundle {
  const map = createTestMap(
    'map.shoals',
    Array.from({ length: 200 }, () => '.'.repeat(200)),
  );
  const base = createTestContent();
  const { movement, xp_curve, progression } = base.balance;
  const levels = Array.from({ length: 24 }, (_, i) => 100 * (i + 1));
  const content = createTestContent({
    maps: { [map.id]: map },
    zones: { [ZONE]: createTestZone({ id: ZONE, spawn: { x: 10, z: 50 }, map }) },
    classes: { 'class.t': createTestClass({ id: 'class.t', zoneId: ZONE }) },
    balance: {
      ...base.balance,
      movement: { ...movement, run_factor: RUN_FACTOR },
      xp_curve: { ...xp_curve, max_level: 25 },
      progression: { ...progression, xp_to_next: levels },
      hazards: {
        ...{ grounds: {}, interval_ms: 1000 },
        ...{ release_ms: 1200, regen_pause_s: 3, grace_s: 10 },
      },
    },
  });
  return tide ? withTestTide(content, ZONE, undefined, tide) : content;
}

export interface Walker {
  readonly sim: Simulation;
  readonly entity: EntityId;
  at(): Position;
  /** Metres a second of the last tick. */
  speed(): number;
  factor(): number;
  send(type: string, payload: unknown): void;
  moveTo(x: number, z: number, seq?: number): void;
  steer(angle: number | null, seq: number): void;
  run(ticks: number): TickReport[];
}

export interface WalkerOptions {
  content?: ContentBundle;
  level?: number;
  bot?: boolean;
  runs?: boolean;
  sim?: Simulation;
  id?: string;
}

export function walkerAt(x: number, z: number, options: WalkerOptions = {}): Walker {
  const { content = waterContent(), level = 1, bot, runs = true, id = 'c1' } = options;
  const sim = options.sim ?? createTestSimulation({ modules: GAME_MODULES, content });
  sim.enqueue({
    type: PRESENCE_COMMANDS.spawn,
    actor: null,
    payload: {
      ...{ characterId: id, name: id, classId: 'class.t', zoneId: ZONE },
      ...{ position: { x, z, heading: 0 }, progress: { level, xp: 0, sp: 0 } },
      ...(bot ? { bot: true } : {}),
    },
  });
  sim.step();
  const entity = findPlayerEntity(sim.world, id);
  if (entity === undefined) throw new Error('no character');
  const at = () => sim.world.require(entity, Position);
  let before = at();
  const send = (type: string, payload: unknown): void =>
    sim.enqueue({ type, actor: entity, payload });
  if (runs) send(LOCOMOTION_COMMANDS.setRun, { run: true });
  return {
    ...{ sim, entity, at, send },
    speed: () => (Math.hypot(at().x - before.x, at().z - before.z) * 1000) / sim.tickMs,
    factor: () => speedFactorOf(sim.world, entity),
    moveTo: (toX, toZ, seq = 1) => send(MOVEMENT_COMMANDS.moveTo, { x: toX, z: toZ, seq }),
    steer: (angle, seq) => send(MOVEMENT_COMMANDS.steer, { angle, seq }),
    run: (ticks) =>
      Array.from({ length: ticks }, () => {
        before = at();
        return sim.step();
      }),
  };
}

export const isCarried = ({ sim, entity }: Walker): boolean =>
  sim.world.get(entity, MovePath)?.ride === true;

export const events = <K extends EmittedEvent['type']>(reports: TickReport[], type: K) =>
  reports.flatMap((report) =>
    report.events.filter((e): e is Extract<EmittedEvent, { type: K }> => e.type === type),
  );
