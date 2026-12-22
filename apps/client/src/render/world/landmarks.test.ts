import { describe, expect, it } from 'vitest';
import { Matrix4, Vector3, type InstancedMesh } from 'three';
import {
  BEAM_HEIGHT_M,
  SILHOUETTE_NEAR_M,
  createLandmarks,
  glowTexture,
  isLandmarkProp,
} from './landmarks';
import { createWaterfalls, waterfallSheet } from './waterfalls';
import type { ZoneScene } from '@ronnage/content-schema';
import { fakeAtmosphereUniforms } from './fake-uniforms';

function scene(): ZoneScene {
  return {
    id: 'map.l',
    source: 'l.tmj',
    width_m: 64,
    depth_m: 64,
    ground: { cell_size_m: 8, cols: 8, rows: 8, palette: ['grass'], runs: [64, 0] },
    spawns: [],
    areas: [],
    props: [
      { model: 'waystone', x: 10, z: 10, rot: 0, scale: 1 },
      { model: 'waystone', x: 50, z: 50, rot: 0, scale: 1 },
      { model: 'tree_giant', x: 30, z: 30, rot: 0, scale: 1 },
      { model: 'fortress_tower', x: 40, z: 20, rot: 0, scale: 1, height: 20 },
      { model: 'waterfall', x: 20, z: -10, rot: 0, scale: 1, width: 8, height: 20 },
    ],
  };
}

const uniforms = () => fakeAtmosphereUniforms();

describe('landmarks (M6.2 §10.4)', () => {
  it('picks the landmark props', () => {
    expect(isLandmarkProp({ model: 'tree_giant', x: 0, z: 0, rot: 0, scale: 1 })).toBe(true);
    expect(isLandmarkProp({ model: 'fortress_tower', x: 0, z: 0, rot: 0, scale: 1 })).toBe(false);
    expect(
      isLandmarkProp({ model: 'fortress_tower', x: 0, z: 0, rot: 0, scale: 1, height: 20 }),
    ).toBe(true);
  });

  it('one instanced beam per waystone, discovered ones turquoise; beacon light registered', () => {
    const lights: number[][] = [];
    const landmarks = createLandmarks(scene(), () => 1, {
      uniforms: uniforms(),
      areas: [
        {
          id: 'black_watch',
          nameKey: 'a',
          kind: 'landmark',
          levelRange: null,
          rect: { x: 30, z: 10, width: 20, depth: 20 },
        },
      ],
      registerNightLight: (x, y, z) => {
        lights.push([x, y, z]);
        return () => lights.pop();
      },
    });
    const beams = landmarks.group.getObjectByName('landmarks:beams') as unknown as {
      count: number;
      instanceColor: { array: Float32Array };
    };
    expect(beams.count).toBe(2);
    landmarks.setDiscovered([{ x: 10, z: 10 }]);
    const colors = beams.instanceColor.array;
    expect(colors[0]! + colors[1]! + colors[2]!).not.toBeCloseTo(
      colors[3]! + colors[4]! + colors[5]!,
      3,
    );
    // The beacon plus one cool rune light per waystone (round 1).
    expect(lights.length).toBe(3);
    expect(lights.filter((light) => light[1]! > 20)).toHaveLength(1);
    landmarks.setQuality({ landmarkViewM: 900 });
    landmarks.update(new Vector3(30 + SILHOUETTE_NEAR_M + 50, 10, 30));
    const silhouettes = landmarks.group.children.filter((child) =>
      child.name.startsWith('landmarks:silhouette'),
    );
    expect(silhouettes.length).toBe(2);
    expect(silhouettes.some((child) => child.visible)).toBe(true);
    landmarks.dispose();
    expect(lights.length).toBe(0);
    expect(BEAM_HEIGHT_M).toBeGreaterThan(30);
  });

  it('an awakening flares the beam of that stone, then it settles', () => {
    const landmarks = createLandmarks(scene(), () => 0, { uniforms: uniforms(), areas: [] });
    const beams = landmarks.group.getObjectByName('landmarks:beams') as InstancedMesh;
    const matrix = new Matrix4();
    landmarks.awaken(50, 50);
    landmarks.update(new Vector3(0, 10, 0));
    beams.getMatrixAt(1, matrix);
    const wide = new Vector3().setFromMatrixScale(matrix).x;
    expect(wide).toBeGreaterThan(2);
    beams.getMatrixAt(0, matrix);
    expect(new Vector3().setFromMatrixScale(matrix).x).toBe(1);
    landmarks.awaken(500, 500);
    landmarks.dispose();
  });

  it('glow texture fades to transparent at the rim', () => {
    const texture = glowTexture(16);
    const data = texture.image.data as Uint8Array;
    expect(data[(8 * 16 + 8) * 4 + 3]).toBeGreaterThan(200);
    expect(data[3]).toBe(0);
    texture.dispose();
  });
});

describe('waterfalls (M6.2 §10.5)', () => {
  it('a sheet spans the drop from the lip to the foot', () => {
    const sheet = waterfallSheet(
      { model: 'waterfall', x: 0, z: 0, rot: 0, scale: 1, width: 10, height: 30 },
      5,
    );
    sheet.computeBoundingBox();
    expect(sheet.boundingBox!.max.y).toBeCloseTo(35, 0);
    expect(sheet.boundingBox!.min.y).toBeLessThan(5.5);
    sheet.dispose();
  });

  it('builds sheets, spray and mist and a rainbow only at Bílá stužka', () => {
    const falls = createWaterfalls(scene(), () => 0, uniforms(), [
      {
        id: 'white_ribbon',
        nameKey: 'a',
        kind: 'landmark',
        levelRange: null,
        rect: { x: 10, z: -20, width: 20, depth: 20 },
      },
    ]);
    expect(falls.group.getObjectByName('waterfalls:sheet')).toBeDefined();
    expect(falls.group.getObjectByName('waterfalls:spray')).toBeDefined();
    const bow = falls.group.getObjectByName('waterfalls:rainbow')!;
    falls.setQuality({ postProcessing: 'full', waterAnimated: true });
    // Sun towards +x/-z: the camera stands on the sun side and looks away from it at the bow.
    falls.update(new Vector3(20 + 0.51 * 60, 10, -1.4 - 0.86 * 60));
    expect(bow.visible).toBe(true);
    falls.setQuality({ postProcessing: 'fxaa', waterAnimated: true });
    falls.update(new Vector3(20 + 0.51 * 60, 10, -1.4 - 0.86 * 60));
    expect(bow.visible).toBe(false);
    falls.dispose();
  });
});
