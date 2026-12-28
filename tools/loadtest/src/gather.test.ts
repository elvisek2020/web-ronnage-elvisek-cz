import type { ContentBundle } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { GATHER_THERE_M, GatherController, GatherError, gatherPlanOf } from './gather';

const content = {
  zones: {
    'zone.t': {
      waystones: [
        { id: 'home', x: 70, z: 128, known_by_default: true },
        { id: 'port', x: 508, z: 1299, known_by_default: true },
        { id: 'hill', x: 200, z: 312 },
      ],
    },
  },
} as unknown as ContentBundle;
const plan = gatherPlanOf(content, 'zone.t', 'port');
const standing = (x: number, z: number) => ({ x, z, moving: false });

describe('--gather', () => {
  it('plans the way from the known stones and names a wrong stone', () => {
    expect(plan).toEqual({ stone: 'port', at: { x: 508, z: 1299 }, from: [{ x: 70, z: 130.5 }] });
    expect(() => gatherPlanOf(content, 'zone.t', 'nowhere')).toThrow(GatherError);
    expect(() => gatherPlanOf(content, 'zone.t', 'nowhere')).toThrow(/home, port, hill/);
  });

  it('walks all the way to a stone nobody knows from the start', () => {
    const hill = gatherPlanOf(content, 'zone.t', 'hill');
    expect(hill.from).toEqual([]);
    const bot = new GatherController(hill);
    expect(bot.next({ x: 60, z: 140 })).toEqual({ x: hill.at.x, z: hill.at.z + 2.5 });
    expect(bot.tick(0, standing(60, 140))).toBeNull();
    expect(bot.next(hill.at)).toBeNull();
  });

  it('walks to the stone, travels standing still, then wanders', () => {
    const bot = new GatherController(plan);
    expect(bot.next({ x: 60, z: 140 })).toEqual({ x: 70, z: 130.5 });
    expect(bot.tick(0, standing(60, 140))).toBeNull();
    expect(bot.tick(0, { x: 70, z: 130.5, moving: true })).toBeNull();
    expect(bot.tick(100, standing(70, 130.5))).toBe('port');
    expect(bot.holding(4_000)).toBe(true);
    expect(bot.tick(4_000, standing(70, 130.5))).toBeNull();
    bot.onEnded(4_100);
    expect(bot.holding(4_200)).toBe(false);
    expect(bot.next({ x: 510, z: 1301 })).toBeNull();
    expect(bot.counters).toEqual({ travels: 1, refused: {}, arrived: true });
    expect(bot.tick(9_000, standing(508, 1299 + GATHER_THERE_M - 1))).toBeNull();
  });

  it('asks again after a refusal and after a lost answer', () => {
    const bot = new GatherController(plan);
    expect(bot.tick(0, standing(70, 130))).toBe('port');
    bot.onRejected(100, 'in_combat');
    expect(bot.tick(1_000, standing(70, 130))).toBeNull();
    expect(bot.tick(4_200, standing(70, 130))).toBe('port');
    expect(bot.tick(13_300, standing(70, 130))).toBe('port');
    expect(bot.counters).toEqual({ travels: 3, refused: { in_combat: 1 }, arrived: false });
  });
});
