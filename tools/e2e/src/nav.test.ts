import type { PathMessage } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { distance } from './movement';
import {
  NAV_CONTENT,
  NAV_POINTS,
  WORLD_GUIDE_MARKERS,
  chunkPathsOf,
  freshNavPlayer,
  missingWorldGuideMarkers,
  retimedPathMismatch,
  runStateIs,
  speedIs,
} from './nav';

const planned: PathMessage = { seq: 4, tick: 10, speed: 9, points: [60, 140, 96, 136, 104, 136] };
const retimed: PathMessage = {
  seq: 4,
  tick: 16,
  speed: 5,
  points: [64.2, 139.5, 96, 136, 104, 136],
  retimed: true,
};

describe('nav scenario constants', () => {
  it('keeps the minimap target on the rim of zoom step 2, diagonally', () => {
    const gap = distance(NAV_POINTS.meadow, NAV_POINTS.minimapTarget);
    expect(gap).toBeGreaterThan(NAV_CONTENT.minimapRadiusM - 1);
    expect(gap).toBeLessThanOrEqual(NAV_CONTENT.minimapRadiusM + 0.5);
    // M4.15: the map click goes far beyond any single path search.
    expect(distance(NAV_POINTS.meadow, NAV_POINTS.farStone)).toBeGreaterThan(900);
    expect(NAV_POINTS.minimapTarget.x).not.toBe(NAV_POINTS.meadow.x);
    expect(NAV_POINTS.minimapTarget.z).not.toBe(NAV_POINTS.meadow.z);
    // Long enough to switch speed after 0.6 s of running, even at 9 m/s (> 10 m left).
    expect(distance(NAV_POINTS.spawn, NAV_POINTS.outsideGate)).toBeGreaterThan(9 * 0.6 + 10);
  });

  it('generates a letters-only character name within 3..16 on the .test domain', () => {
    const player = freshNavPlayer(() => 1);
    expect(player.characterName).toBe('Bezecbbbbbbbb');
    expect(player.characterName).toMatch(/^[A-Za-z]{3,16}$/);
    expect(player.email).toMatch(/^e2e-nav-[0-9a-f]{12}@ronnage\.test$/);
    expect(player.classId).toBe('class.rune_mage');
  });
});

describe('run helpers', () => {
  it('compares speeds within 1e-6 and run states exactly', () => {
    expect(speedIs(9.0000001, 9)).toBe(true);
    expect(speedIs(9.01, 9)).toBe(false);
    expect(speedIs(5 * 1.8, 9)).toBe(true);
    expect(runStateIs({ run: true, locked: false }, true, false)).toBe(true);
    expect(runStateIs({ run: true, locked: true }, true, false)).toBe(false);
    expect(runStateIs(undefined, false, false)).toBe(false);
  });

  it('accepts a matching re-timed path', () => {
    expect(retimedPathMismatch(retimed, planned, 5, { x: 64, z: 139.6 })).toBeNull();
  });

  it('describes every mismatch of a re-timed path', () => {
    const own = { x: 64, z: 139.6 };
    const { retimed: _flag, ...unflagged } = retimed;
    expect(retimedPathMismatch(unflagged, planned, 5, own)).toContain('retimed is undefined');
    expect(retimedPathMismatch({ ...retimed, seq: 5 }, planned, 5, own)).toContain('seq 5');
    expect(retimedPathMismatch(retimed, planned, 9, own)).toContain('speed 5, expected 9');
    expect(retimedPathMismatch({ ...retimed, partial: true }, planned, 5, own)).toContain(
      'partial',
    );
    expect(retimedPathMismatch(retimed, planned, 5, { x: 70, z: 139.6 })).toContain('starts at');
    expect(
      retimedPathMismatch({ ...retimed, points: [64.2, 139.5, 100, 136] }, planned, 5, own),
    ).toContain('ends at');
    expect(retimedPathMismatch({ ...retimed, points: [1, 2, 3] }, planned, 5, own)).toContain(
      'malformed',
    );
  });
});

describe('bundle helpers', () => {
  it('finds lazily loaded chunks of a Vite build', () => {
    const code =
      'import("./three-Cb1.js");const a="/assets/_virtual_ronnage-zone-scenes-DB.js";' +
      'const b=\'assets/index-Dq.js\';const css="./index-Dw.css"';
    expect(chunkPathsOf(code)).toEqual([
      '/assets/three-Cb1.js',
      '/assets/_virtual_ronnage-zone-scenes-DB.js',
      '/assets/index-Dq.js',
    ]);
  });

  it('matches the world guide in plain JSON and in minified form', () => {
    const json =
      'const g={"conBands":{"trivial_max":-5},"zones":{"zone.greenhollow":{"areas":[{"id":"honey_meadow","levelRange":{"min":1,"max":2}}]}}};localStorage.getItem("ronnage.settings.v1")';
    const minified =
      'var g={conBands:{trivial_max:-5},zones:{"zone.greenhollow":{areas:[{id:`honey_meadow`,levelRange:{min:1,max:2}}]}}};k=`ronnage.settings.v1`';
    expect(missingWorldGuideMarkers(json)).toEqual([]);
    expect(missingWorldGuideMarkers(minified)).toEqual([]);
    expect(missingWorldGuideMarkers('levelRange:{min:1,max:3}')).toEqual(
      WORLD_GUIDE_MARKERS.map((marker) => marker.label),
    );
  });
});
