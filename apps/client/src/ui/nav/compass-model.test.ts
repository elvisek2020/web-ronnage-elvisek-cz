import { describe, expect, it } from 'vitest';
import { bearingChanged, compassModel } from './compass-model';

const DEG = Math.PI / 180;

describe('compassModel ticks', () => {
  it('shows a 180° window with ticks every 15° and labels at the 8 points', () => {
    const { ticks } = compassModel(0, null, []);
    expect(ticks).toHaveLength(13);
    expect(ticks[0]).toMatchObject({ deg: 270, offset: -1, labelKey: 'ui.nav.dir_w' });
    expect(ticks[6]).toMatchObject({ deg: 0, offset: 0, labelKey: 'ui.nav.dir_n', major: true });
    expect(ticks[12]).toMatchObject({ deg: 90, offset: 1, labelKey: 'ui.nav.dir_e' });
    expect(ticks.filter((tick) => tick.labelKey !== null)).toHaveLength(5);
  });

  it('wraps around north', () => {
    const { ticks } = compassModel(350 * DEG, null, []);
    const north = ticks.find((tick) => tick.deg === 0);
    expect(north?.offset).toBeCloseTo(10 / 90, 9);
    expect(ticks.every((tick) => tick.deg >= 0 && tick.deg < 360)).toBe(true);
    expect(ticks.every((tick) => tick.offset >= -1 && tick.offset <= 1)).toBe(true);
  });

  it('puts east in the centre when looking east', () => {
    const { ticks } = compassModel(90 * DEG, null, []);
    expect(ticks.find((tick) => tick.offset === 0)?.labelKey).toBe('ui.nav.dir_e');
  });
});

describe('compassModel markers', () => {
  const self = { x: 100, z: 100 };

  it('places a marker by its bearing relative to the camera', () => {
    const { markers } = compassModel(0, self, [{ id: 'town', x: 130, z: 70 }]); // north-east
    expect(markers[0]).toMatchObject({ id: 'town', edge: 0, distanceM: 42, showDistance: true });
    expect(markers[0]?.offset).toBeCloseTo(0.5, 9);
  });

  it('east is +90° (right edge) when looking north', () => {
    const { markers } = compassModel(0, self, [{ id: 'route', x: 150, z: 100 }]);
    expect(markers[0]?.offset).toBeCloseTo(1, 9);
    expect(markers[0]?.edge).toBe(0);
  });

  it('clamps markers behind the camera to the nearer edge', () => {
    const { markers } = compassModel(0, self, [
      { id: 'target', x: 90, z: 120 }, // south-south-west: beyond the left edge
      { id: 'route', x: 110, z: 120 }, // south-south-east: beyond the right edge
    ]);
    expect(markers[0]).toMatchObject({ id: 'target', edge: -1, offset: -1 });
    expect(markers[1]).toMatchObject({ id: 'route', edge: 1, offset: 1 });
  });

  it('wraps marker bearings across north', () => {
    const { markers } = compassModel(350 * DEG, self, [{ id: 'route', x: 110, z: 0 }]);
    expect(markers[0]?.edge).toBe(0);
    expect(markers[0]?.offset).toBeGreaterThan(0);
  });

  it('hides the distance of a less important marker next to another one', () => {
    const { markers } = compassModel(0, self, [
      { id: 'town', x: 150, z: 99 },
      { id: 'target', x: 150, z: 101 },
      { id: 'route', x: 100, z: 50 },
    ]);
    const byId = Object.fromEntries(markers.map((marker) => [marker.id, marker]));
    expect(byId.target?.showDistance).toBe(true);
    expect(byId.town?.showDistance).toBe(false);
    expect(byId.route?.showDistance).toBe(true);
  });

  it('of two friends at one edge shows the metres of the nearer one, and none of them beside those of a quest', () => {
    const shown = (quest: { x: number; z: number }) =>
      compassModel(0, self, [
        { id: 'friend:far', x: 140, z: 1100 },
        { id: 'friend:near', x: 101, z: 400 },
        { id: 'quest', ...quest },
      ])
        .markers.filter(({ showDistance }) => showDistance)
        .map(({ id }) => id);
    expect(shown({ x: 200, z: 0 })).toEqual(['friend:near', 'quest']);
    // A quest behind the character a little to the side: the labels would touch.
    expect(shown({ x: 160, z: 900 })).toEqual(['quest']);
  });

  it('has no markers without a self pose and skips broken points', () => {
    expect(compassModel(0, null, [{ id: 'route', x: 1, z: 1 }]).markers).toEqual([]);
    expect(compassModel(0, self, [{ id: 'route', x: NaN, z: 1 }]).markers).toEqual([]);
  });
});

describe('bearingChanged', () => {
  it('refreshes on more than half a degree, also across north', () => {
    expect(bearingChanged(null, 0)).toBe(true);
    expect(bearingChanged(0, 0.3 * DEG)).toBe(false);
    expect(bearingChanged(0, 0.6 * DEG)).toBe(true);
    expect(bearingChanged(359.9 * DEG, 0.1 * DEG)).toBe(false);
  });
});

describe('route marker (M4.15)', () => {
  it('its distance wins over the goal of a quest next to it', () => {
    const model = compassModel(0, { x: 0, z: 0 }, [
      { id: 'quest', x: 1, z: -300 },
      { id: 'route', x: 0, z: -400 },
    ]);
    const shown = Object.fromEntries(model.markers.map((m) => [m.id, m.showDistance]));
    expect(shown).toEqual({ quest: false, route: true });
  });
});

describe('quest marker (M6.1)', () => {
  it('shows the metres to the edge of the area and gives way to the walk', () => {
    const at = { x: 0, z: 0 };
    const [quest] = compassModel(0, at, [{ id: 'quest', x: 0, z: -90, metres: 60 }]).markers;
    expect(quest).toMatchObject({ distanceM: 60, showDistance: true });
    const both = compassModel(0, at, [
      { id: 'quest', x: 0, z: -90, metres: 60 },
      { id: 'route', x: 1, z: -90 },
      { id: 'town', x: 2, z: -90 },
    ]).markers;
    const shown = Object.fromEntries(both.map((m) => [m.id, m.showDistance]));
    expect(shown).toEqual({ quest: false, route: true, town: false });
  });
});
