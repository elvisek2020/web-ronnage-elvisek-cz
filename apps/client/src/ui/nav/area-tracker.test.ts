import { describe, expect, it } from 'vitest';
import { TEST_WORLD_GUIDE, zoneGuideOf } from '../../world-guide';
import { AREA_CONFIRM_MS, AreaAnnouncer, AreaTracker, areaSubtitle } from './area-tracker';

const areas = zoneGuideOf(TEST_WORLD_GUIDE, 'zone.test').areas;

describe('AreaTracker', () => {
  it('announces the first fix at once', () => {
    const tracker = new AreaTracker(areas);
    const first = tracker.update(10, 10, 0);
    expect(first.entered?.id).toBe('town');
    expect(first.current?.id).toBe('town');
    expect(tracker.update(11, 10, 100).entered).toBeNull();
  });

  it('a first fix in no area announces nothing', () => {
    const tracker = new AreaTracker(areas);
    expect(tracker.update(200, 200, 0)).toEqual({ current: null, entered: null });
  });

  it('confirms a new area only after it held for 600 ms', () => {
    const tracker = new AreaTracker(areas);
    tracker.update(10, 10, 0);
    expect(tracker.update(50, 10, 1_000)).toEqual({ current: areas[0], entered: null });
    expect(tracker.update(51, 10, 1_000 + AREA_CONFIRM_MS - 1).entered).toBeNull();
    const confirmed = tracker.update(52, 10, 1_000 + AREA_CONFIRM_MS);
    expect(confirmed.entered?.id).toBe('meadow');
    expect(tracker.area?.id).toBe('meadow');
  });

  it('does not flicker when walking along a border', () => {
    const tracker = new AreaTracker(areas);
    tracker.update(39, 10, 0);
    for (let t = 100; t < 3_000; t += 100) {
      const x = t % 200 === 0 ? 41 : 39; // town / meadow every other tick
      expect(tracker.update(x, 10, t).entered).toBeNull();
    }
    expect(tracker.area?.id).toBe('town');
  });

  it('leaving into no area is confirmed silently', () => {
    const tracker = new AreaTracker(areas);
    tracker.update(10, 10, 0);
    tracker.update(10, 200, 100);
    const left = tracker.update(10, 200, 100 + AREA_CONFIRM_MS);
    expect(left).toEqual({ current: null, entered: null });
    // Coming back is a new entry (banner again).
    tracker.update(10, 10, 2_000);
    expect(tracker.update(10, 10, 2_000 + AREA_CONFIRM_MS).entered?.id).toBe('town');
  });

  it('reset makes the next fix immediate again', () => {
    const tracker = new AreaTracker(areas);
    tracker.update(10, 10, 0);
    tracker.reset();
    expect(tracker.area).toBeNull();
    expect(tracker.update(50, 10, 10).entered?.id).toBe('meadow');
  });
});

describe('areaSubtitle', () => {
  it('town = safe place, ranges as one or two levels, none otherwise', () => {
    expect(areaSubtitle({ kind: 'town', levelRange: null })).toEqual({ key: 'ui.nav.area_safe' });
    expect(areaSubtitle({ kind: 'wild', levelRange: { min: 2, max: 4 } })).toEqual({
      key: 'ui.nav.area_levels_label',
      params: { min: 2, max: 4 },
    });
    expect(areaSubtitle({ kind: 'landmark', levelRange: { min: 5, max: 5 } })).toEqual({
      key: 'ui.nav.area_level_label',
      params: { min: 5 },
    });
    expect(areaSubtitle({ kind: 'landmark', levelRange: null })).toBeNull();
  });
});

describe('AreaAnnouncer (M6.2)', () => {
  const valley = { id: 'valley', kind: 'wild' as const };
  const town = { id: 'town', kind: 'town' as const };
  const meadow = { id: 'honey_meadow', kind: 'wild' as const };
  const glades = { id: 'glades', kind: 'wild' as const };
  const gate = { id: 'linden_gate', kind: 'landmark' as const };

  it('announces small areas always and a region only when it changes', () => {
    const announcer = new AreaAnnouncer();
    expect(announcer.enter(town)).toBe(true);
    expect(announcer.enter(valley)).toBe(true);
    expect(announcer.enter(meadow)).toBe(true);
    expect(announcer.enter(valley)).toBe(false);
    expect(announcer.enter(town)).toBe(true);
    expect(announcer.enter(valley)).toBe(false);
    expect(announcer.enter(gate)).toBe(true);
    expect(announcer.enter(glades)).toBe(true);
    expect(announcer.enter(gate)).toBe(true);
    expect(announcer.enter(valley)).toBe(true);
    announcer.reset();
    expect(announcer.enter(valley)).toBe(true);
  });
});
