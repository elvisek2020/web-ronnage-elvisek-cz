/**
 * Partial paths and `detour` on the real map (ADR 0012, docs/milestones/M4.2.md §4.1, §10): the
 * click pairs the E2E scenario `play` uses, checked against the real content and navigation grid
 * through the real GAME_MODULES. Limits come from `balance.movement`; only the click positions
 * (from the spec) are fixed here.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle, Zone } from '@ronnage/content-schema';
import {
  findPlayerEntity,
  GAME_MODULES,
  MOVEMENT_COMMANDS,
  MOVEMENT_ERRORS,
  PRESENCE_COMMANDS,
  type CommandResult,
  type EntityId,
  type MoveToPayload,
  type SimEvents,
  type SpawnPayload,
} from '@ronnage/sim';
import { createTestSimulation } from '@ronnage/sim/testing';
import { beforeAll, describe, expect, it } from 'vitest';

const CONTENT_DIR = resolve(import.meta.dirname, '../../../content');

let content: ContentBundle;
let zone: Zone;

beforeAll(async () => {
  const result = await checkContent(CONTENT_DIR);
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
  const [first] = Object.values(content.zones).filter((z) => z.map !== undefined);
  if (!first) throw new Error('no zone with a map');
  zone = first;
}, 60_000);

/** A fresh player of the first class at (x, z) clicks (tx, tz); the move_to result + started. */
function click(
  from: { x: number; z: number },
  to: { x: number; z: number },
): { result: CommandResult | undefined; started: SimEvents['movement.started'] | undefined } {
  const sim = createTestSimulation({ modules: GAME_MODULES, content });
  const classId = Object.keys(content.classes).sort()[0] as string;
  sim.enqueue({
    type: PRESENCE_COMMANDS.spawn,
    actor: null,
    payload: {
      characterId: 'detour',
      name: 'Zkousec',
      classId,
      zoneId: zone.id,
      position: { x: from.x, z: from.z, heading: 0 },
    } satisfies SpawnPayload,
  });
  sim.step();
  const player = findPlayerEntity(sim.world, 'detour') as EntityId;
  sim.enqueue({
    type: MOVEMENT_COMMANDS.moveTo,
    actor: player,
    payload: { x: to.x, z: to.z, seq: 1 } satisfies MoveToPayload,
  });
  const report = sim.step();
  const event = report.events.find((e) => e.type === 'movement.started');
  return {
    result: report.commands[0]?.result,
    started: event?.type === 'movement.started' ? event.payload : undefined,
  };
}

function polylineLength(points: readonly { x: number; z: number }[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.z - points[i - 1]!.z);
  }
  return total;
}

describe('partial paths on the real map (M4.2)', () => {
  it('walks the first max_path_length_m of the detour from the market square behind the west wall', () => {
    const { result, started } = click(zone.spawn_point, { x: 20, z: 140 });
    expect(result).toEqual({ ok: true });
    expect(started?.partial).toBe(true);
    expect(polylineLength(started?.points ?? [])).toBeCloseTo(
      content.balance.movement.max_path_length_m,
      6,
    );
  });

  it('refuses a detour longer than max_detour_path_length_m as detour', () => {
    expect(click({ x: 28, z: 140 }, { x: 10, z: 140 }).result).toEqual({
      ok: false,
      reason: MOVEMENT_ERRORS.detour,
    });
  });

  it('M6.2: the brook gorge opened the old south edge, so the stream pair is walkable now', () => {
    // Until M6.2 (112, 250) -> (126, 250) crossed the stream at the 256 m border and was a
    // `detour`; the Potoční soutěska pass (docs/milestones/M6.2.md §3.1) leads round it.
    expect(click({ x: 112, z: 250 }, { x: 126, z: 250 }).result).toEqual({ ok: true });
  });
});
