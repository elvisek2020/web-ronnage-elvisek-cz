import type { WorldGuideArea, WorldGuideWaystone, WorldGuideZone } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { leadingPlaces } from './atlas-model';
import { NO_MAP_RIGHTS, type MapRights } from './types';
import { createFog, revealAround } from '../nav/fog';
import {
  ATLAS_MAX_ZOOM,
  ATLAS_OPEN_ZOOM,
  atlasClickAction,
  atlasLabels,
  clampToViewport,
  clampView,
  clearLabelPlace,
  clearLabelShift,
  exploredShare,
  fitScale,
  isRegionArea,
  localPointOf,
  maxZoomFor,
  metresToHint,
  nearWaystone,
  nearestCompassWaystone,
  openingView,
  panBy,
  rangeBand,
  regionLabelAnchor,
  scaleBarMetres,
  screenToWorld,
  unlockedRespawnPoints,
  shownWaystones,
  waystoneMarks,
  worldToScreen,
  zoomAt,
  type AtlasViewport,
  commonRoles,
  peopleAt,
  personShown,
  pinchView,
  placeView,
} from './atlas-model';

/** Test fixture of `balance.world.waystone_use_radius_m`. */
const RADIUS_M = 5;

const area = (
  id: string,
  kind: WorldGuideArea['kind'],
  rect: [number, number, number, number],
  extra: Partial<WorldGuideArea> = {},
): WorldGuideArea => ({
  id,
  nameKey: `area.t.${id}`,
  kind,
  levelRange: kind === 'town' ? null : { min: 5, max: 8 },
  rect: { x: rect[0], z: rect[1], width: rect[2], depth: rect[3] },
  discover: null,
  vista: null,
  ...extra,
});

const STONES: WorldGuideWaystone[] = [
  { id: 'lipovec', nameKey: 'waystone.lipovec.name', x: 70, z: 128, knownByDefault: true },
  { id: 'navrsi', nameKey: 'waystone.navrsi.name', x: 200, z: 312, knownByDefault: false },
  { id: 'rakosna', nameKey: 'waystone.rakosna.name', x: 400, z: 416, knownByDefault: false },
];

const ZONE: WorldGuideZone = {
  areas: [
    area('town', 'town', [40, 110, 50, 50]),
    area('honey_meadow', 'wild', [64, 62, 38, 28]),
    area('stone_table', 'landmark', [320, 140, 20, 20], { discover: { xp: 600 } }),
    area('vista_valley', 'landmark', [260, 290, 20, 20], {
      vista: { yawDeg: 215, tiltDeg: 18, distanceM: 90 },
    }),
    area('linden_gate', 'landmark', [248, 108, 32, 48]),
    area('rakosna', 'town', [370, 380, 40, 40]),
    area('glades', 'wild', [272, 0, 288, 272]),
    area('valley', 'wild', [0, 0, 256, 256], { levelRange: { min: 1, max: 6 } }),
  ],
  town: { x: 65, z: 135 },
  waystones: STONES,
  respawnPoints: [
    { id: 'lipovec', area: 'town', x: 60, z: 140, waystone: 'lipovec' },
    { id: 'rakosna', area: 'rakosna', x: 392, z: 404, waystone: 'rakosna' },
  ],
};

describe('atlas labels', () => {
  it('regions are wild areas named like a biome', () => {
    expect(isRegionArea({ id: 'glades', kind: 'wild' })).toBe(true);
    expect(isRegionArea({ id: 'valley', kind: 'wild' })).toBe(true);
    expect(isRegionArea({ id: 'honey_meadow', kind: 'wild' })).toBe(false);
    expect(isRegionArea({ id: 'glades', kind: 'landmark' })).toBe(false);
  });

  it('orders regions, towns, small areas, landmarks and hides undiscovered hidden places', () => {
    const labels = atlasLabels(ZONE, new Set());
    expect(labels.map((label) => `${label.kind}:${label.id}`)).toEqual([
      'region:glades',
      'region:valley',
      'town:town',
      'town:rakosna',
      'area:honey_meadow',
      'vista:vista_valley',
      'landmark:linden_gate',
    ]);
    expect(labels.find((label) => label.id === 'rakosna')?.respawn).toBe(true);
    // Glades: the stone table (330, 150) lies inside, the name steps aside.
    expect(labels.find((label) => label.id === 'glades')).toMatchObject({ x: 416, z: 136 });
    const later = atlasLabels(ZONE, new Set(['stone_table']));
    expect(later.some((label) => label.id === 'stone_table' && label.kind === 'hidden')).toBe(true);
  });

  it('R2.4: a landmark on another one never takes its name away: it is named from near, below it', () => {
    const areas = [
      area('hlaska_top', 'landmark', [728, 582, 36, 40]),
      area('black_watch', 'landmark', [700, 560, 80, 80]),
    ];
    const [whole, part, ...rest] = atlasLabels({ ...ZONE, areas }, new Set());
    expect(rest).toEqual([]);
    // The first one of two names in one place stays.
    expect(whole).toMatchObject({ id: 'black_watch', x: 740, z: 600, minZoom: 1.8 });
    expect(part).toMatchObject({ id: 'hlaska_top', x: 746, z: 622, minZoom: 4 });
  });

  it('M6.3: a place the painting shows is named at every zoom, a town from its stone on', () => {
    const drawings = new Map([['linden_gate', { x: 260, z: 130, halfX: 8, halfZ: 6 }]]);
    const labels = atlasLabels(ZONE, new Set(), drawings);
    expect(labels.find((label) => label.id === 'linden_gate')).toMatchObject({
      x: 260,
      z: 130,
      minZoom: 1,
      topZ: 124,
      drawing: { halfX: 8, halfZ: 6 },
    });
    expect(labels.find((label) => label.id === 'vista_valley')).toMatchObject({
      minZoom: 1.4,
      drawing: null,
    });
    // Lipovec: the middle of the area and the stone in it.
    expect(labels.find((label) => label.id === 'town')?.seenAt).toEqual([
      { x: 65, z: 135 },
      expect.objectContaining({ x: 70, z: 128 }),
    ]);
  });

  it('colours a level range by its lowest level against the own level', () => {
    const bands = { trivial_max: -5, easy_max: -2, even_max: 1, hard_max: 3 };
    expect(rangeBand({ min: 1, max: 6 }, 1, bands)).toBe('even');
    expect(rangeBand({ min: 5, max: 8 }, 1, bands)).toBe('deadly');
    expect(rangeBand({ min: 5, max: 8 }, 3, bands)).toBe('hard');
    expect(rangeBand({ min: 1, max: 6 }, 12, bands)).toBe('trivial');
    expect(rangeBand(null, 1, bands)).toBeNull();
    expect(rangeBand({ min: 1, max: 6 }, 1, null)).toBeNull();
  });
});

describe('waystones', () => {
  it('known by default counts as discovered; states follow the stone the character is at', () => {
    const none = waystoneMarks(STONES, new Set(), null).map((mark) => mark.state);
    expect(none).toEqual(['known', 'unknown', 'unknown']);
    const at = waystoneMarks(STONES, new Set(['rakosna']), 'lipovec').map((mark) => mark.state);
    expect(at).toEqual(['here', 'unknown', 'travel']);
  });

  it('shows only the stones the character knows; staff see all of them', () => {
    const ids = (...args: Parameters<typeof shownWaystones>) =>
      shownWaystones(...args).map(({ id }) => id);
    const zone = { waystones: STONES };
    expect(ids(zone, new Set())).toEqual(['lipovec']);
    expect(ids(zone, new Set(['rakosna']))).toEqual(['lipovec', 'rakosna']);
    expect(ids(zone, new Set(), true)).toEqual(['lipovec', 'navrsi', 'rakosna']);
    expect(ids({}, new Set())).toEqual([]);
  });

  it('finds the nearest known stone within the use radius only', () => {
    expect(nearWaystone(STONES, new Set(), 72, 130, RADIUS_M)?.id).toBe('lipovec');
    expect(nearWaystone(STONES, new Set(), 80, 128, RADIUS_M)).toBeNull();
    expect(nearWaystone(STONES, new Set(), 200, 312, RADIUS_M)).toBeNull();
    expect(nearWaystone(STONES, new Set(['navrsi']), 201, 313, RADIUS_M)?.id).toBe('navrsi');
    expect(nearWaystone(STONES, new Set(), Number.NaN, 0, RADIUS_M)).toBeNull();
  });

  it('respawn points unlock with their stone', () => {
    const points = ZONE.respawnPoints ?? [];
    expect(unlockedRespawnPoints(points, STONES, new Set()).map((p) => p.id)).toEqual(['lipovec']);
    expect(unlockedRespawnPoints(points, STONES, new Set(['rakosna'])).map((p) => p.id)).toEqual([
      'lipovec',
      'rakosna',
    ]);
  });
});

describe('explored share', () => {
  it('counts revealed fog cells; no fog = everything', () => {
    const fog = createFog(64, 64);
    expect(exploredShare(fog)).toBe(0);
    revealAround(fog, 32, 32, 100);
    expect(exploredShare(fog)).toBe(1);
    expect(exploredShare(null)).toBe(1);
  });
});

describe('view maths', () => {
  const vp: AtlasViewport = { width: 800, height: 600, zoneWidth: 1024, zoneDepth: 1024 };

  it('fits the zone, maps world and screen both ways', () => {
    expect(fitScale(vp)).toBeCloseTo(600 / 1024);
    const view = clampView({ cx: 0, cz: 0, zoom: 1 }, vp);
    expect(view).toEqual({ cx: 512, cz: 512, zoom: 1 });
    const s = worldToScreen(view, vp, 512, 512);
    expect(s).toEqual({ sx: 400, sy: 300 });
    const w = screenToWorld(view, vp, 400 + 60, 300);
    expect(w.x).toBeCloseTo(512 + 60 / (600 / 1024));
  });

  it('zooms around the cursor and clamps zoom and centre', () => {
    const start = clampView({ cx: 512, cz: 512, zoom: 1 }, vp);
    const zoomed = zoomAt(start, vp, 4, 600, 300);
    const before = screenToWorld(start, vp, 600, 300);
    const after = screenToWorld(zoomed, vp, 600, 300);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.z).toBeCloseTo(before.z);
    expect(zoomAt(zoomed, vp, 1000, 0, 0).zoom).toBe(ATLAS_MAX_ZOOM);
    // M4.15: close up, the corner of the zone may come to the middle, never farther.
    const panned = panBy({ cx: 512, cz: 512, zoom: 4 }, vp, 100000, 100000);
    expect(panned).toEqual({ cx: 0, cz: 0, zoom: 4 });
  });

  it('the margin around the zone grows with the zoom without a jump', () => {
    let previous = 512;
    for (let zoom = 1; zoom <= 4; zoom += 0.05) {
      const { cz } = clampView({ cx: 0, cz: 0, zoom }, vp);
      expect(previous - cz).toBeGreaterThanOrEqual(0);
      expect(previous - cz).toBeLessThan(60);
      previous = cz;
    }
    expect(previous).toBe(0);
  });

  it('picks a round scale bar length', () => {
    expect(scaleBarMetres(0.6)).toBe(200);
    expect(scaleBarMetres(5)).toBe(20);
    expect(scaleBarMetres(1.1)).toBe(100);
  });
});

describe('pointer position under the UI scale', () => {
  const vp: AtlasViewport = { width: 996, height: 596, zoneWidth: 1024, zoneDepth: 1024 };
  /** A 1000 × 600 viewport (2 px border) at local (40, 60) of the HUD, zoomed by `k`. */
  const box = (k: number) => ({
    rect: { left: 40 * k, top: 60 * k, width: 1000 * k },
    offsetWidth: 1000,
    clientLeft: 2,
    clientTop: 2,
  });

  it('finds the drawn world point at every scale', () => {
    const view = clampView({ cx: 400, cz: 500, zoom: 3 }, vp);
    const drawn = worldToScreen(view, vp, 420, 480);
    for (const k of [0.8, 1, 1.2, 1.4]) {
      // Where the browser shows that point (client px).
      const clientX = (40 + 2 + drawn.sx) * k;
      const clientY = (60 + 2 + drawn.sy) * k;
      const { sx, sy } = localPointOf(box(k), clientX, clientY);
      const point = screenToWorld(view, vp, sx, sy);
      expect(point.x).toBeCloseTo(420);
      expect(point.z).toBeCloseTo(480);
    }
  });

  it('a drag of the pointer moves the paper by the same distance on the screen', () => {
    const view = clampView({ cx: 512, cz: 512, zoom: 4 }, vp);
    const k = 1.4;
    const from = localPointOf(box(k), 500, 400);
    const to = localPointOf(box(k), 570, 330);
    const grabbed = screenToWorld(view, vp, from.sx, from.sy);
    const panned = panBy(view, vp, to.sx - from.sx, to.sy - from.sy);
    const under = screenToWorld(panned, vp, to.sx, to.sy);
    expect(under.x).toBeCloseTo(grabbed.x);
    expect(under.z).toBeCloseTo(grabbed.z);
  });

  it('counts an element without a size as unscaled', () => {
    const empty = {
      rect: { left: 5, top: 6, width: 0 },
      offsetWidth: 0,
      clientLeft: 0,
      clientTop: 0,
    };
    expect(localPointOf(empty, 15, 26)).toEqual({ sx: 10, sy: 20 });
  });
});

describe('max zoom', () => {
  it('stops a small zone early and keeps the 1 km zone deep', () => {
    const big = { width: 900, height: 900, zoneWidth: 1024, zoneDepth: 1024 };
    const small = { width: 900, height: 900, zoneWidth: 256, zoneDepth: 256 };
    expect(maxZoomFor(big, 2)).toBeCloseTo((2 * 3.2) / (900 / 1024));
    expect(maxZoomFor(small, 2)).toBeCloseTo(Math.max(1, (2 * 3.2) / (900 / 256)));
    expect(maxZoomFor({ width: 100, height: 100, zoneWidth: 1024, zoneDepth: 1024 }, 2)).toBe(
      ATLAS_MAX_ZOOM,
    );
    const vp = { ...big, maxZoom: 2 };
    expect(zoomAt({ cx: 512, cz: 512, zoom: 1 }, vp, 10, 450, 450).zoom).toBe(2);
  });
});

describe('region label anchor', () => {
  const rect = { x: 0, z: 0, width: 200, depth: 200 };

  it('keeps the centre when nothing is near it', () => {
    expect(regionLabelAnchor(rect, [])).toEqual({ x: 100, z: 100 });
    expect(
      regionLabelAnchor(rect, [
        { x: 10, z: 10 },
        { x: 500, z: 500 },
      ]),
    ).toEqual({ x: 100, z: 100 });
  });

  it('steps away from a town at the centre', () => {
    const anchor = regionLabelAnchor(rect, [{ x: 100, z: 104 }]);
    expect(anchor).not.toEqual({ x: 100, z: 100 });
    expect(Math.hypot(anchor.x - 100, anchor.z - 104)).toBeGreaterThan(40);
  });

  it('never writes the name of a region across a big town (Kotvín)', () => {
    const town = { x: 40, z: 90, width: 130, depth: 100 };
    const middle = { x: 105, z: 140 };
    expect(regionLabelAnchor(rect, [middle])).toEqual({ x: 100, z: 100 });
    expect(regionLabelAnchor(rect, [middle], [town])).toEqual({ x: 100, z: 50 });
  });
});

describe('compass waystone', () => {
  it('points to the nearest known stone, not the one at hand nor the town', () => {
    const zone = { waystones: STONES };
    const town = { x: 65, z: 135 };
    // At Lipovec: the only known stone is next to the town and at hand.
    expect(nearestCompassWaystone(zone, new Set(), { x: 70, z: 130 }, town)).toBeNull();
    expect(
      nearestCompassWaystone(zone, new Set(['navrsi', 'rakosna']), { x: 70, z: 130 }, town)?.id,
    ).toBe('navrsi');
    // Standing at Návrší: points on to Rákosná.
    expect(
      nearestCompassWaystone(zone, new Set(['navrsi', 'rakosna']), { x: 201, z: 313 }, town)?.id,
    ).toBe('rakosna');
  });
});

describe('opening view and clicks (M4.15)', () => {
  const vp = { width: 1200, height: 800, zoneWidth: 1024, zoneDepth: 1024 };
  const zone = { width: 1024, depth: 1024 };
  const stone = (state: 'here' | 'travel' | 'known' | 'unknown') => ({
    state,
    stone: { id: 'lipovec', nameKey: 'n', x: 60, z: 140, knownByDefault: true },
  });
  const point = { x: 500, z: 600 };

  it('puts the character in the middle, at least three times enlarged', () => {
    const view = openingView({ cx: 10, cz: 10, zoom: 1 }, { x: 500, z: 600 }, vp);
    expect(view).toEqual({ cx: 500, cz: 600, zoom: ATLAS_OPEN_ZOOM });
    expect(worldToScreen(view, vp, 500, 600)).toEqual({ sx: 600, sy: 400 });
  });

  it('keeps a closer zoom of the last time; exact also at the edge of the zone (Lipovec)', () => {
    expect(openingView({ cx: 10, cz: 10, zoom: 5 }, { x: 500, z: 600 }, vp).zoom).toBe(5);
    for (const self of [
      { x: 60, z: 140 },
      { x: 0, z: 1024 },
    ]) {
      const view = openingView({ cx: 500, cz: 500, zoom: 1 }, self, vp);
      expect(worldToScreen(view, vp, self.x, self.z)).toEqual({ sx: 600, sy: 400 });
    }
  });

  it('opens on a small page at the asked scale, not at three times the zone (a phone)', () => {
    const small: AtlasViewport = { ...vp, width: 956, height: 330, maxZoom: 16 };
    const near = openingView({ cx: 10, cz: 10, zoom: 1 }, point, small, 1.5);
    const a = worldToScreen(near, small, 500, 600);
    const b = worldToScreen(near, small, 600, 600);
    expect(a).toEqual({ sx: 478, sy: 165 });
    expect(b.sx - a.sx).toBeCloseTo(150, 6);
  });

  it('two fingers apart come nearer, and what was between them stays there', () => {
    const from = { cx: 500, cz: 600, zoom: 3 };
    const start = [
      { sx: 500, sy: 300 },
      { sx: 600, sy: 300 },
    ] as const;
    const under = screenToWorld(from, vp, 550, 300);
    const apart = pinchView(from, vp, start, [
      { sx: 450, sy: 320 },
      { sx: 650, sy: 320 },
    ]);
    expect(apart.zoom).toBeCloseTo(6, 6);
    const now = worldToScreen(apart, vp, under.x, under.z);
    expect(now.sx).toBeCloseTo(550, 6);
    expect(now.sy).toBeCloseTo(320, 6);
    // Along each other they only move the map.
    const along = pinchView(from, vp, start, [
      { sx: 540, sy: 300 },
      { sx: 640, sy: 300 },
    ]);
    expect(along.zoom).toBe(3);
    expect(worldToScreen(along, vp, under.x, under.z).sx).toBeCloseTo(590, 6);
  });

  const left = (
    rights: MapRights,
    mark: ReturnType<typeof stone> | null,
    at: { x: number; z: number } = point,
  ) => atlasClickAction({ point: at, stone: mark }, zone, rights);
  const states = ['here', 'known', 'unknown'] as const;

  it('left click of a player travels or selects a stone and never walks (M4.17)', () => {
    expect(left(NO_MAP_RIGHTS, stone('travel'))).toEqual({
      kind: 'travel',
      waystoneId: 'lipovec',
    });
    for (const state of states) {
      expect(left(NO_MAP_RIGHTS, stone(state))).toEqual({ kind: 'select', waystoneId: 'lipovec' });
    }
    expect(left(NO_MAP_RIGHTS, null)).toBeNull();
  });

  it('the staff test mode walks to the ground, staff jump to any stone (M4.17)', () => {
    const superMode = { walk: true, jump: true, characters: true };
    expect(left(superMode, null)).toEqual({ kind: 'walk', x: 500, z: 600 });
    expect(left(superMode, null, { x: -1, z: 5 })).toBeNull();
    const staff = { walk: false, jump: true, characters: true };
    expect(left(staff, null)).toBeNull();
    for (const rights of [staff, superMode]) {
      for (const state of [...states, 'travel'] as const) {
        expect(left(rights, stone(state))).toEqual({ kind: 'jump', waystoneId: 'lipovec' });
      }
    }
  });

  it('a destination outside the view is pulled inside its edge', () => {
    expect(clampToViewport(-500, 400, vp, 30)).toEqual({ sx: 30, sy: 400, clamped: true });
    expect(clampToViewport(600, 400, vp, 30)).toEqual({ sx: 600, sy: 400, clamped: false });
  });
});

describe('people at a waystone (M6)', () => {
  it('names the marks the map has most of', () => {
    const roles = ['keeper', 'trader', 'trader', 'armourer', 'armourer', 'trader', 'innkeeper'];
    const people = roles.map((role) => ({ role }));
    expect(commonRoles(people, 3)).toEqual(['trader', 'armourer', 'keeper']);
    expect(commonRoles([], 3)).toEqual([]);
  });

  it('lists whoever stands within reach, nearest first', () => {
    const people = [
      { id: 'far', x: 41, z: 0 },
      { id: 'b', x: 30, z: 0 },
      { id: 'a', x: 0, z: 5 },
    ];
    expect(peopleAt(people, { x: 0, z: 0 }).map(({ id }) => id)).toEqual(['a', 'b']);
  });
});

describe('quests on the atlas (M6.1)', () => {
  const vp: AtlasViewport = { width: 1000, height: 800, zoneWidth: 1024, zoneDepth: 1024 };

  it('marks worth a trip show in the whole view, the others with the people', () => {
    expect(personShown(1, 'ready')).toBe(true);
    expect(personShown(1, 'main')).toBe(true);
    expect(personShown(1, 'side')).toBe(false);
    expect(personShown(1, undefined)).toBe(false);
    expect(personShown(2, undefined)).toBe(true);
  });

  it('shows a place with its whole area in sight, never too close', () => {
    const point = placeView({ x: 500, z: 500, radiusM: 0 }, vp);
    expect(point).toEqual({ cx: 500, cz: 500, zoom: 4 });
    const area = placeView({ x: 500, z: 500, radiusM: 60 }, vp);
    expect(area.zoom).toBeGreaterThan(2);
    expect(120 * fitScale(vp) * area.zoom).toBeLessThan(vp.height / 2);
    expect(placeView({ x: 500, z: 500, radiusM: 400 }, vp).zoom).toBe(2);
  });

  it('measures to the edge of an area', () => {
    const zone = 'zone.test';
    expect(metresToHint({ shape: 'circle', zone, x: 0, z: 0, radius: 10 }, 13, 0)).toBe(3);
    expect(metresToHint({ shape: 'circle', zone, x: 0, z: 0, radius: 10 }, 5, 0)).toBe(0);
    expect(metresToHint({ shape: 'rect', zone, x: 0, z: 0, width: 4, depth: 4 }, 7, 8)).toBe(5);
    expect(metresToHint({ shape: 'point', zone, x: 0, z: 0 }, 3, 4)).toBe(5);
  });
});

describe('names on the atlas make room (M6.1)', () => {
  const box = { cx: 100, cy: 100, w: 80, h: 20 };

  it('stay where they are while nothing is under them', () => {
    expect(clearLabelShift(box, [{ sx: 100, sy: 140, r: 15 }], [], 40)).toBe(0);
  });

  it('move the short way off the own arrow, a number and other names', () => {
    const below = clearLabelShift(box, [{ sx: 100, sy: 96, r: 12 }], [], 40);
    expect(below).toBeGreaterThan(0);
    expect(100 + (below ?? 0) - 10).toBeGreaterThanOrEqual(108);
    const between = clearLabelShift(box, [{ sx: 100, sy: 96, r: 12 }], [{ ...box, cy: 122 }], 60);
    expect(between).toBeLessThan(0);
  });

  it('step aside, too, when that is the shorter way (names of regions, M4.17)', () => {
    const column = [-60, -40, -20, 0, 20, 40, 60].map((dy) => ({ sx: 70, sy: 100 + dy, r: 12 }));
    const place = clearLabelPlace(box, column, [], 90, 110);
    expect(place?.dx).toBeGreaterThan(0);
    expect(place?.dy).toBe(0);
    expect(clearLabelPlace(box, [], [], 90, 110)).toEqual({ dx: 0, dy: 0 });
    expect(clearLabelPlace(box, [{ sx: 100, sy: 100, r: 400 }], [], 90, 110)).toBeNull();
  });

  it('go when there is no room near by', () => {
    expect(clearLabelShift(box, [{ sx: 100, sy: 100, r: 60 }], [], 40)).toBeNull();
  });
});

describe('numbers of the quests (M6.1)', () => {
  const place = (questId: string, shape: 'point' | 'circle', x: number) => ({
    questId,
    hint: { shape, zone: '', x, z: 0, radius: 5 } as never,
  });

  it('puts the number at the point the tracker shows, and at every area', () => {
    const near = place('a', 'point', 10);
    const far = place('a', 'point', 50);
    const area = place('a', 'circle', 90);
    const all = [near, far, area];
    expect(leadingPlaces(all, new Map())).toEqual(new Set([near, area]));
    expect(leadingPlaces(all, new Map([['a', { x: 48, z: 1 }]]))).toEqual(new Set([far, area]));
  });
});
