import { describe, expect, it } from 'vitest';
import { eventPlacesOf, leadsToEvent, metresToEvent } from '../ui/nav/event-places';
import { chainEntry, TEST_CHAIN_ZONE, TEST_GUIDE } from './chain-fixture';
import { stepNow } from './step-now';

const ME = { level: 5, zoneId: TEST_CHAIN_ZONE };
const now = (over: Parameters<typeof chainEntry>[0], me = ME) =>
  stepNow(chainEntry(over), TEST_GUIDE, me);
const burning = (over: Parameters<typeof chainEntry>[0]) =>
  now(over)?.fires.map(({ burns }) => burns);

describe('the step of a chain as the world needs it (R2.3)', () => {
  it('fires burn from the announcement on, those of `out` no more', () => {
    expect(burning({ phase: 'announced' })).toEqual([true, true, true]);
    expect(burning({ out: [1] })).toEqual([true, false, true]);
    // Won: all of them, whatever the last list said. Lost: what burnt burns on until the end.
    expect(burning({ phase: 'success', out: [0, 1] })).toEqual([false, false, false]);
    expect(burning({ phase: 'failure', out: [0] })).toEqual([false, true, true]);
    expect(now({ step: 'trail' })?.fires).toEqual([]);
  });

  it('says when something can be done, and by whom', () => {
    expect(now({ phase: 'announced' })).toMatchObject({ running: false, open: true, mine: true });
    expect(now({})).toMatchObject({ running: true, open: true });
    expect(now({ phase: 'failure' })).toMatchObject({ running: false, open: false });
    expect(now({}, { ...ME, level: 4 })?.mine).toBe(false);
  });

  it('is nothing for another zone, a step this build does not know, a raid, and without one', () => {
    expect(now({}, { ...ME, zoneId: 'zone.other' })).toBeNull();
    expect(now({ step: 'later' })).toBeNull();
    expect(now({ kind: 'invasion' })).toBeNull();
    expect(stepNow(null, TEST_GUIDE, ME)).toBeNull();
  });
});

describe('the step on the maps', () => {
  const words = { step: () => 'the step', fire: 'a fire' };

  it('marks the ground of the step and every fire that still burns', () => {
    const places = eventPlacesOf(now({ out: [1] }), words);
    expect(places.map(({ key }) => key)).toEqual(['event', 'fire:0', 'fire:2']);
    expect(places[0]).toMatchObject({ kind: 'step', x: 80, z: 100, radius: 20, label: 'the step' });
    expect(places[2]).toMatchObject({ kind: 'fire', x: 80, z: 112, radius: 0, label: 'a fire' });
  });

  it('marks nothing below the level, after the end and without a step', () => {
    expect(eventPlacesOf(now({}, { ...ME, level: 4 }), words)).toEqual([]);
    expect(eventPlacesOf(now({ phase: 'success' }), words)).toEqual([]);
    expect(eventPlacesOf(null, words)).toEqual([]);
  });

  it('measures to the edge, and knows a quest that leads there', () => {
    const [step] = eventPlacesOf(now({}), words);
    expect(metresToEvent(step!, { x: 80, z: 150 })).toBe(30);
    expect(metresToEvent(step!, { x: 80, z: 110 })).toBe(0);
    expect(leadsToEvent({ x: 80, z: 100 }, step!)).toBe(true);
    expect(leadsToEvent({ x: 81, z: 100 }, step!)).toBe(false);
    expect(leadsToEvent(null, step!)).toBe(false);
  });
});
