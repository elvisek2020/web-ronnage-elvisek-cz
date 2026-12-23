import { describe, expect, it } from 'vitest';
import { QuestUseIntent, USE_INTERVAL_MS } from './quest-use-intent';

const point = { objectId: 'wild_thyme', index: 2, x: 10, z: 0 };

describe('QuestUseIntent', () => {
  it('uses a point at hand at once and walks to a farther one', () => {
    const intent = new QuestUseIntent(3);
    expect(intent.plan(point, { x: 7, z: 0 }, 0)).toBe('use');
    expect(intent.plan(point, { x: 6.9, z: 0 }, 0)).toBe('walk');
    expect(intent.target).toBeNull();
  });

  it('uses it once on arrival, a step inside the reach (the figure may be ahead)', () => {
    const intent = new QuestUseIntent(3);
    intent.walk(point);
    expect(intent.arrived({ x: 0, z: 0 }, 0)).toBeNull();
    expect(intent.arrived({ x: 7, z: 0 }, 10)).toBeNull();
    expect(intent.arrived({ x: 7.7, z: 0 }, 20)).toEqual(point);
    intent.sent(20);
    expect(intent.arrived({ x: 9, z: 0 }, 5000)).toBeNull();
  });

  it('forgets the walk when something else is meant', () => {
    const intent = new QuestUseIntent(3);
    intent.walk(point);
    intent.cancel();
    expect(intent.arrived({ x: 10, z: 0 }, 0)).toBeNull();
  });

  it('keeps the gap between two uses', () => {
    const intent = new QuestUseIntent(3);
    intent.sent(1000);
    expect(intent.plan(point, point, 1000 + USE_INTERVAL_MS - 1)).toBe('wait');
    expect(intent.plan(point, point, 1000 + USE_INTERVAL_MS)).toBe('use');
    intent.walk(point);
    expect(intent.arrived(point, 1000 + USE_INTERVAL_MS - 1)).toBeNull();
    expect(intent.arrived(point, 1000 + USE_INTERVAL_MS)).toEqual(point);
  });
});
