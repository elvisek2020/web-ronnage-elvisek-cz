/** P1: one character on the real land of the tide, at the hour of the sea a test wants. No creatures: the water does nothing to them. */
import type { ContentBundle, ZoneTide } from '@ronnage/content-schema';
import { openGullies, smoothLine, type OpenGully } from '@ronnage/shared';
import {
  findPlayerEntity,
  GAME_MODULES,
  LOCOMOTION_COMMANDS,
  MOVEMENT_COMMANDS,
  MovePath,
  NPC_WALK_COMMANDS,
  Position,
  PRESENCE_COMMANDS,
  type EntityId,
  type SimEvents,
  type Simulation,
} from '@ronnage/sim';
import { createTestSimulation } from '@ronnage/sim/testing';

export const SHOALS_ZONE = 'zone.greenhollow';

/** The content without its creatures. */
export function withoutCreatures(content: ContentBundle): ContentBundle {
  const zone = content.zones[SHOALS_ZONE];
  if (!zone) throw new Error(`no ${SHOALS_ZONE}`);
  return {
    ...content,
    zones: { ...content.zones, [SHOALS_ZONE]: { ...zone, spawns: [] } },
  };
}

export function tideOfZone(content: ContentBundle): ZoneTide {
  const tide = content.zones[SHOALS_ZONE]?.tide;
  if (!tide) throw new Error(`${SHOALS_ZONE} has no tide`);
  return tide;
}

export const gulliesOf = (content: ContentBundle): OpenGully[] =>
  openGullies(tideOfZone(content).gullies);
export const chainLineOf = (content: ContentBundle) =>
  smoothLine(tideOfZone(content).chain?.line ?? []);

/** The server says what time it is, as it does every few seconds. */
export function setHour(sim: Simulation, worldMs: number): void {
  sim.enqueue({
    ...{ type: NPC_WALK_COMMANDS.worldClock, actor: null },
    payload: { epochMs: worldMs },
  });
}

export interface Visitor {
  readonly sim: Simulation;
  readonly entity: EntityId;
  readonly at: () => Position;
  readonly path: () => MovePath | undefined;
  readonly send: (type: string, payload: unknown) => void;
}

export interface VisitorOptions {
  content: ContentBundle;
  x: number;
  z: number;
  worldMs: number;
  level?: number;
  classId?: string;
  sim?: Simulation;
  id?: string;
  bot?: boolean;
}

export function visitorAt(options: VisitorOptions): Visitor {
  const {
    content,
    x,
    z,
    worldMs,
    level = 20,
    classId = 'class.warden',
    id = 'visitor',
    bot,
  } = options;
  const sim = options.sim ?? createTestSimulation({ modules: GAME_MODULES, seed: 7, content });
  setHour(sim, worldMs);
  sim.enqueue({
    ...{ type: PRESENCE_COMMANDS.spawn, actor: null },
    payload: {
      ...{ characterId: id, name: id, classId, zoneId: SHOALS_ZONE },
      ...{ position: { x, z, heading: 0 }, progress: { level, xp: 0, sp: 0 } },
      ...(bot ? { bot } : {}),
    },
  });
  sim.step();
  const entity = findPlayerEntity(sim.world, id);
  if (entity === undefined) throw new Error('nobody came');
  const send = (type: string, payload: unknown) => sim.enqueue({ type, actor: entity, payload });
  send(LOCOMOTION_COMMANDS.setRun, { run: true });
  return {
    ...{ sim, entity, send },
    at: () => sim.world.require(entity, Position),
    path: () => sim.world.get(entity, MovePath),
  };
}

export interface Walk {
  seconds: number;
  /** Metres from where he wanted to go. */
  missM: number;
  carried: boolean;
  /** How often the way got another speed. */
  retimed: number;
  longestStepM: number;
}

/** One click, then the character is watched until it stands. */
export function walkTo(visitor: Visitor, x: number, z: number, maxTicks = 3000): Walk {
  const { at, entity, path, send, sim } = visitor;
  let retimed = 0;
  let carried = false;
  const off = [
    sim.bus.on('movement.retimed', (e: SimEvents['movement.retimed']) => {
      if (e.entity === entity) retimed++;
    }),
  ];
  send(MOVEMENT_COMMANDS.moveTo, { x, z, seq: 1 });
  let ticks = 0;
  let longestStepM = 0;
  do {
    const before = at();
    sim.step();
    ticks++;
    longestStepM = Math.max(longestStepM, Math.hypot(at().x - before.x, at().z - before.z));
    carried ||= path()?.ride === true;
  } while (path() && ticks < maxTicks);
  for (const stop of off) if (typeof stop === 'function') stop();
  const missM = Math.hypot(at().x - x, at().z - z);
  return { seconds: ticks / 10, missM, carried, retimed, longestStepM };
}
