/**
 * „Kde to je? Kam to uteklo?“ (docs/modules/client-voice.md „Slova vedle boje“): the client says it from the state alone, when a creature that had the
 * character for a target has none any more. Here the real Popeláři of the content are met and left behind: they do give up, and near enough to be heard.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle } from '@ronnage/content-schema';
import {
  applyDamage,
  autoAttackTargetOf,
  Dead,
  healFull,
  LOCOMOTION_COMMANDS,
  MOVEMENT_COMMANDS,
  Position,
} from '@ronnage/sim';
import { contextOf } from '@ronnage/sim/testing';
import { beforeAll, expect, it } from 'vitest';
import { enterCamps, pairsOf, peopleAt } from './camps';

/** The client waits so long before it says it (`LOST_MS` of features/people). */
const LOOKS_ROUND_TICKS = 12;
const LIMIT_TICKS = 600;

let content: ContentBundle;
beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error('the content has faults');
  content = result.bundle;
});

it('whoever runs away from a pair is given up, mostly within hearing', () => {
  const { radius_m: radiusM } = content.voices!.calls!.moments!;
  const distances: number[] = [];
  let runs = 0;
  for (const pair of pairsOf(content)) {
    for (const seed of [1, 2, 3]) {
      const from = { x: pair.at.x + 4, z: pair.at.z + 2 };
      const { sim, player } = enterCamps(
        { content, classId: 'class.warden', level: 19, gear: 'beacon', seed },
        from,
      );
      const { world } = sim;
      const send = (type: string, payload: object) => sim.enqueue({ type, actor: player, payload });
      for (let i = 0; i < 30; i++) sim.step();
      const [first] = peopleAt(sim, pair);
      applyDamage(contextOf(sim), first!, 5, player);
      sim.step();
      // Away from the middle of the camp, back to Lipovec.
      send(LOCOMOTION_COMMANDS.setRun, { run: true });
      send(MOVEMENT_COMMANDS.moveTo, { x: 60, z: 140, seq: 1 });
      runs += 1;
      const hunted = () =>
        peopleAt(sim, pair).filter(
          (mob) => !world.has(mob, Dead) && autoAttackTargetOf(world, mob) === player,
        );
      let had = hunted();
      let quietFor = 0;
      for (let i = 0; i < LIMIT_TICKS; i++) {
        // He runs, he does not fall.
        healFull(contextOf(sim), player);
        sim.step();
        const now = hunted();
        if (now.length > 0) [had, quietFor] = [now, 0];
        else if (had.length > 0) quietFor += 1;
        if (quietFor === LOOKS_ROUND_TICKS) break;
      }
      if (quietFor < LOOKS_ROUND_TICKS) continue;
      const at = world.require(player, Position);
      distances.push(
        Math.min(
          ...had.map((mob) => {
            const { x, z } = world.require(mob, Position);
            return Math.hypot(x - at.x, z - at.z);
          }),
        ),
      );
    }
  }
  const text = distances.map((d) => d.toFixed(0)).join(' ');
  expect(distances.length, text).toBe(runs);
  expect(distances.filter((d) => d <= radiusM).length / runs, text).toBeGreaterThan(0.85);
});
