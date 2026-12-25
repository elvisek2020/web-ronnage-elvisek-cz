import type { CombatEventMessage } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import {
  combatEventSfx,
  distanceGain,
  MAX_PAN,
  panFor,
  pickVariant,
  planCombatSfx,
  uiSfx,
  type CombatSfxContext,
} from './sfx';
import type { Point2 } from './types';

const RULES = { sfx_ref_distance_m: 6, sfx_max_distance_m: 40 };
const SELF = 1;

function event(
  src: number,
  dst: number,
  extra: Partial<CombatEventMessage> = {},
): CombatEventMessage {
  return { src, dst, dmg: 5, crit: false, miss: false, killed: false, ...extra };
}

function context(
  positions: Record<number, Point2>,
  extra: Partial<CombatSfxContext> = {},
): CombatSfxContext {
  return {
    selfId: SELF,
    positionOf: (id) => positions[id] ?? null,
    listener: { x: 0, z: 0 },
    listenerYaw: null,
    rules: RULES,
    ...extra,
  };
}

describe('combatEventSfx', () => {
  it('maps miss, crit and hit, plus death on a kill', () => {
    expect(combatEventSfx({ miss: true, crit: false, killed: false })).toEqual(['miss']);
    expect(combatEventSfx({ miss: false, crit: true, killed: false })).toEqual(['crit']);
    expect(combatEventSfx({ miss: false, crit: false, killed: false })).toEqual(['hit']);
    expect(combatEventSfx({ miss: false, crit: false, killed: true })).toEqual(['hit', 'death']);
    expect(combatEventSfx({ miss: false, crit: true, killed: true })).toEqual(['crit', 'death']);
  });
});

describe('ground that hurts (M4.18)', () => {
  it('hisses once for a crowd, own burn first, and is no fight', () => {
    const burns = [2, SELF, 3].map((dst) => event(0, dst, { hazard: 'ember' }));
    const near = { 2: { x: 20, z: 0 }, 3: { x: 1, z: 0 } };
    expect(planCombatSfx({ tick: 1, events: burns }, context(near))).toEqual({
      sounds: [{ id: 'burn', gain: 1, pan: null }],
      ownCombat: false,
      ownKilled: false,
    });
    const others = burns.filter(({ dst }) => dst === 2);
    const [far] = planCombatSfx({ tick: 1, events: others }, context(near)).sounds;
    expect(far).toMatchObject({ id: 'burn' });
    expect(far?.gain).toBeLessThan(1);
    const deadly = [event(0, SELF, { hazard: 'ember', killed: true })];
    expect(planCombatSfx({ tick: 1, events: deadly }, context({}))).toMatchObject({
      sounds: [{ id: 'burn' }],
      ownKilled: true,
    });
  });
});

describe('distanceGain', () => {
  it('is full up to ref, linear to max, absent at and beyond max', () => {
    expect(distanceGain(0, RULES)).toBe(1);
    expect(distanceGain(6, RULES)).toBe(1);
    expect(distanceGain(23, RULES)).toBeCloseTo(0.5);
    expect(distanceGain(39.99, RULES)).toBeGreaterThan(0);
    expect(distanceGain(40, RULES)).toBeNull();
    expect(distanceGain(100, RULES)).toBeNull();
  });
});

describe('panFor', () => {
  // Default camera: yaw 0 = camera south of the target looking north (−z), right = +x.
  it('pans by the side relative to the camera view', () => {
    expect(panFor({ x: 0, z: 0 }, { x: 10, z: 0 }, 0)).toBeCloseTo(MAX_PAN);
    expect(panFor({ x: 0, z: 0 }, { x: -10, z: 0 }, 0)).toBeCloseTo(-MAX_PAN);
    expect(panFor({ x: 0, z: 0 }, { x: 0, z: -10 }, 0)).toBeCloseTo(0);
    expect(panFor({ x: 0, z: 0 }, { x: 5, z: -5 }, 0)).toBeCloseTo(Math.SQRT1_2);
    expect(panFor({ x: 0, z: 0 }, { x: 0, z: 0 }, 0)).toBe(0);
  });

  it('follows the camera yaw', () => {
    // yaw 90°: camera east of the target looking west (−x), right = −z.
    expect(panFor({ x: 0, z: 0 }, { x: 0, z: -10 }, Math.PI / 2)).toBeCloseTo(MAX_PAN);
    expect(panFor({ x: 0, z: 0 }, { x: -10, z: 0 }, Math.PI / 2)).toBeCloseTo(0);
  });
});

describe('planCombatSfx', () => {
  it('attenuates other entities by distance and skips those out of range', () => {
    const plan = planCombatSfx(
      { tick: 1, events: [event(10, 11), event(12, 13, { miss: true }), event(14, 15)] },
      context({ 11: { x: 3, z: 4 }, 13: { x: 23, z: 0 }, 15: { x: 40, z: 0 } }),
    );
    expect(plan.sounds).toEqual([
      { id: 'hit', gain: 1, pan: null },
      { id: 'miss', gain: expect.closeTo(0.5) as number, pan: null },
    ]);
    expect(plan.ownCombat).toBe(false);
  });

  it('falls back to the attacker position and skips events without any position', () => {
    const plan = planCombatSfx(
      { tick: 1, events: [event(10, 11), event(12, 13)] },
      context({ 10: { x: 1, z: 0 } }),
    );
    expect(plan.sounds).toEqual([{ id: 'hit', gain: 1, pan: null }]);
  });

  it('plays no positional sound before the own position is known', () => {
    const plan = planCombatSfx(
      { tick: 1, events: [event(10, 11)] },
      context({ 11: { x: 1, z: 0 } }, { listener: null }),
    );
    expect(plan.sounds).toEqual([]);
  });

  it('plays own events at full volume, centred, and marks combat', () => {
    const plan = planCombatSfx(
      { tick: 1, events: [event(SELF, 20, { crit: true, killed: true }), event(21, SELF)] },
      context({}, { listener: null, listenerYaw: 0 }),
    );
    expect(plan.sounds).toEqual([
      { id: 'crit', gain: 1, pan: null },
      { id: 'death', gain: 1, pan: null },
      { id: 'hit', gain: 1, pan: null },
    ]);
    expect(plan).toMatchObject({ ownCombat: true, ownKilled: false });
  });

  it('reports the own death without a death sound (player_death follows with died())', () => {
    const plan = planCombatSfx(
      { tick: 1, events: [event(21, SELF, { killed: true })] },
      context({}),
    );
    expect(plan.sounds).toEqual([{ id: 'hit', gain: 1, pan: null }]);
    expect(plan).toMatchObject({ ownCombat: false, ownKilled: true });
  });

  it('pans other entities when the camera yaw is known', () => {
    const plan = planCombatSfx(
      { tick: 1, events: [event(10, 11)] },
      context({ 11: { x: 10, z: 0 } }, { listenerYaw: 0 }),
    );
    expect(plan.sounds[0]?.pan).toBeCloseTo(MAX_PAN);
  });

  it('treats everything as foreign without a self id', () => {
    const plan = planCombatSfx(
      { tick: 1, events: [event(SELF, 11)] },
      context({ 11: { x: 50, z: 0 } }, { selfId: null }),
    );
    expect(plan).toEqual({ sounds: [], ownCombat: false, ownKilled: false });
  });
});

describe('uiSfx and pickVariant', () => {
  it('maps UI sounds to sfx ids', () => {
    expect(uiSfx('click')).toBe('ui_click');
    expect(uiSfx('hover')).toBe('ui_hover');
    expect(uiSfx('menu_open')).toBe('menu_open');
    expect(uiSfx('menu_close')).toBe('menu_close');
    expect(uiSfx('coins')).toBe('coins');
    expect(uiSfx('quest_complete')).toBe('quest_complete');
  });

  it('picks files[floor(random × length)]', () => {
    const files = ['a', 'b', 'c'];
    expect(pickVariant(files, () => 0)).toBe('a');
    expect(pickVariant(files, () => 0.5)).toBe('b');
    expect(pickVariant(files, () => 0.999)).toBe('c');
    expect(pickVariant(files, () => 1)).toBe('c');
  });
});

describe('sounds of a fight (R2.1)', () => {
  const skills = { 'skill.sweep': { hit: 'sweep' }, 'skill.snare': { land: 'trap_snap' } } as const;
  const ids = (events: CombatEventMessage[]) =>
    planCombatSfx({ tick: 1, events }, context({ 2: { x: 1, z: 0 } }, { skills })).sounds.map(
      ({ id }) => id,
    );

  it('a skill sounds like itself, once for everybody it hits', () => {
    const hits = [2, 3, 4].map((dst) => event(SELF, dst, { skill: 'skill.sweep' }));
    expect(ids(hits)).toEqual(['sweep']);
    expect(
      ids([hits[0]!, event(SELF, 3, { skill: 'skill.sweep', crit: true, killed: true })]),
    ).toEqual(['sweep', 'crit', 'death']);
    expect(ids([event(SELF, 2, { skill: 'skill.sweep', miss: true }), hits[1]!])).toEqual([
      'miss',
      'sweep',
    ]);
    // Without a sound of its own, and a tick of poison.
    expect(ids([event(SELF, 2, { skill: 'skill.snare' })])).toEqual(['hit']);
    expect(ids([event(SELF, 2, { skill: 'skill.sweep', periodic: true })])).toEqual(['hit']);
  });

  it('a blow that a shield took whole slides off, one that got through hits', () => {
    expect(ids([event(2, SELF, { dmg: 0, absorbed: 9 })])).toEqual(['absorb']);
    expect(ids([event(2, SELF, { dmg: 2, absorbed: 9 })])).toEqual(['hit']);
    expect(ids([event(2, SELF, { dmg: 0, absorbed: 9, hazard: 'ember' })])).toEqual(['burn']);
  });
});
