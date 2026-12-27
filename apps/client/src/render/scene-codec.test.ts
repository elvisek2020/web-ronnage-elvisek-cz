import { encodeGroundRuns } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import {
  base64ToBytes,
  bytesToBase64,
  decodeVarints,
  encodeVarints,
  packRuns,
  packZoneScene,
  unpackRuns,
  unpackZoneScene,
} from './scene-codec';
import { shoalScene } from '../tide/tide-fixture';
import { crossingScene } from './scene-fixture';

describe('scene codec (M6.2 §10.1)', () => {
  it('round-trips varints, including multi-byte values', () => {
    const values = [0, 1, 127, 128, 255, 16_383, 16_384, 1_048_576, 4_194_304, 2 ** 40];
    expect(decodeVarints(encodeVarints(values))).toEqual(values);
    expect(encodeVarints([127]).length).toBe(1);
    expect(encodeVarints([128]).length).toBe(2);
  });

  it('refuses negative or fractional values and truncated input', () => {
    expect(() => encodeVarints([-1])).toThrow(RangeError);
    expect(() => encodeVarints([1.5])).toThrow(RangeError);
    expect(() => decodeVarints(Uint8Array.from([0x80]))).toThrow(RangeError);
  });

  it('base64 matches the platform encoder for every padding length', () => {
    for (const length of [0, 1, 2, 3, 4, 5, 64, 65, 66]) {
      const bytes = Uint8Array.from({ length }, (_, i) => (i * 37 + 11) & 0xff);
      const encoded = bytesToBase64(bytes);
      expect(encoded).toBe(Buffer.from(bytes).toString('base64'));
      expect([...base64ToBytes(encoded)]).toEqual([...bytes]);
    }
    expect(() => base64ToBytes('ab$c')).toThrow(RangeError);
  });

  it('packs run arrays much smaller than JSON', () => {
    const cells = Array.from({ length: 200_000 }, (_, i) => (Math.floor(i / 97) % 5 === 0 ? 1 : 0));
    const runs = encodeGroundRuns(cells);
    const packed = packRuns(runs);
    expect(unpackRuns(packed)).toEqual(runs);
    expect(packed.length).toBeLessThan(JSON.stringify(runs).length * 0.7);
  });

  it('round-trips a zone scene with and without a biome grid', () => {
    const scene = crossingScene();
    expect(unpackZoneScene(packZoneScene(scene))).toEqual(scene);
    const withBiome = {
      ...scene,
      biome: { cell_size_m: 8, cols: 1, rows: 1, palette: ['valley' as const], runs: [1, 0] },
    };
    const packed = packZoneScene(withBiome);
    expect(typeof packed.ground.runs).toBe('string');
    expect(typeof packed.biome?.runs).toBe('string');
    expect(unpackZoneScene(packed)).toEqual(withBiome);
    // P1: the layer of the tide, both of its run arrays.
    const shoals = packZoneScene(shoalScene());
    expect([typeof shoals.tide?.runs, typeof shoals.tide?.rise.runs]).toEqual(['string', 'string']);
    expect(unpackZoneScene(shoals)).toEqual(shoalScene());
  });
});
