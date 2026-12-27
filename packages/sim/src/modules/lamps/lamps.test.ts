import { MobId, SkillId, type ZoneLamps } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import {
  contextOf,
  createTestContent,
  createTestSimulation,
  createTestZone,
  runTicks,
} from '../../testing';
import { GAME_MODULES } from '../registry';
import { InZone, Position } from '../spatial';
import { Mob } from '../spawn';
import { isLamp, isQuieted, lampsIn, lampToLight, lightLamp } from './index';

const ZONE = 'zone.test_lamps';
const LAMPS: ZoneLamps = {
  id: 'pair',
  name_key: 'lamp.pair.name',
  points: [
    { x: 10, z: 10 },
    { x: 14, z: 10 },
  ],
  use_s: 2,
  use_radius_m: 3,
  burn_s: 5,
  quiets: { mob: MobId.parse('mob.landlord'), skill: SkillId.parse('skill.lamp') },
};

function scene() {
  const zone = {
    ...createTestZone({ id: ZONE, spawn: { x: 1, z: 1 }, size: { width: 40, depth: 40 } }),
    lamps: [LAMPS],
  };
  const sim = createTestSimulation({
    modules: GAME_MODULES,
    content: createTestContent({ zones: { [ZONE]: zone } }),
  });
  const ctx = contextOf(sim);
  const stand = (x: number, templateId?: string) => {
    const entity = sim.world.createEntity();
    sim.world.add(entity, Position, { x, z: 10, heading: 0 });
    sim.world.add(entity, InZone, { zoneId: ZONE });
    if (templateId) sim.world.add(entity, Mob, { templateId, slot: -1, homeX: x, homeZ: 10 });
    return entity;
  };
  return { sim, ctx, stand };
}

describe('lamps', () => {
  it('offers the nearest lamp that is out, and says what is no lamp and what is too far', () => {
    const { ctx, stand } = scene();
    const helper = stand(11.5);
    expect(isLamp(ctx, 'pair')).toBe(true);
    expect(isLamp(ctx, 'bowl')).toBe(false);
    expect(lampToLight(ctx, helper, 'bowl')).toBeNull();
    expect(lampToLight(ctx, helper, 'pair')).toEqual({ point: 0, useMs: 2000 });
    lightLamp(ctx, ZONE, 'pair', 0);
    expect(lampToLight(ctx, helper, 'pair')).toEqual({ point: 1, useMs: 2000 });
    expect(lampToLight(ctx, stand(30), 'pair')).toBe('too_far');
  });

  it('quiets the skill only while all of them burn, and tells everybody when one goes out', () => {
    const { ctx, sim, stand } = scene();
    const landlord = stand(20, 'mob.landlord');
    const quiet = () => isQuieted(ctx, landlord, 'skill.lamp');
    lightLamp(ctx, ZONE, 'pair', 0);
    expect(quiet()).toBe(false);
    runTicks(sim, 20);
    lightLamp(ctx, ZONE, 'pair', 1);
    expect(quiet()).toBe(true);
    expect(isQuieted(ctx, landlord, 'skill.claw')).toBe(false);
    expect(isQuieted(ctx, stand(21, 'mob.other'), 'skill.lamp')).toBe(false);
    expect(lampsIn(ctx, ZONE)).toEqual([
      {
        id: 'pair',
        lit: [
          { point: 0, leftMs: 3000 },
          { point: 1, leftMs: 5000 },
        ],
      },
    ]);
    const told = runTicks(sim, 30).flatMap(({ events }) =>
      events.filter(({ type }) => type === 'lamps.changed'),
    );
    // The second one was lit before the first of these ticks, the first one went out in the last.
    const change = { type: 'lamps.changed', payload: { zoneId: ZONE, id: 'pair' } };
    expect(told).toEqual([change, change]);
    expect(quiet()).toBe(false);
    expect(lampsIn(ctx, ZONE)[0]?.lit.map(({ point }) => point)).toEqual([1]);
  });
});
