import type { WorldGuideArea, WorldGuideWaystone, WorldGuideZone } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { createFog, revealAround } from '../nav/fog';
import {
  ATLAS_MAX_ZOOM,
  atlasLabels,
  clampView,
  exploredShare,
  fitScale,
  isRegionArea,
  localPointOf,
  maxZoomFor,
  nearWaystone,
  nearestCompassWaystone,
  panBy,
  rangeBand,
  regionLabelAnchor,
  scaleBarMetres,
  screenToWorld,
  unlockedRespawnPoints,
  waystoneMarks,
  worldToScreen,
  zoomAt,
  type AtlasViewport,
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
    const panned = panBy({ cx: 512, cz: 512, zoom: 4 }, vp, 100000, 100000);
    const half = 300 / (fitScale(vp) * 4);
    expect(panned.cz).toBeCloseTo(half);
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
