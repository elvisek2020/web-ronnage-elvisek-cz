/**
 * M6.4 (docs/milestones/M6.4.md §6): what grows in Slaniska and where nothing may grow. Part of ./scatter, the same rules hold:
 * map-gen blocks the trunks, the client draws them, so both read this list. Owner: W1.
 */
import type { GroundType } from '@ronnage/content-schema';
import type { ScatterClearing, ScatterPreset } from './scatter-types';

export const WEST_PRESETS: Readonly<Partial<Record<GroundType, ScatterPreset>>> = {
  mud: { fill: 0.16, kinds: [{ kind: 'reeds', weight: 1, scale: [0.8, 1.4], blocks: 'none' }] },
  // Salt meadow: reeds and low bushes; a single bare trunk the sea left behind, never a wood of them.
  grass: {
    fill: 0.05,
    grove: 0.08,
    kinds: [
      { kind: 'reeds', weight: 9, scale: [0.7, 1.2], blocks: 'none' },
      { kind: 'bush', weight: 6, scale: [0.6, 1.1], blocks: 'none' },
      { kind: 'tree_dead', weight: 1, scale: [0.7, 1.1], blocks: 'trunk' },
      { kind: 'rock_small', weight: 1, scale: [0.7, 1.3], blocks: 'round', radiusM: 0.5 },
    ],
  },
};

export const WEST_CLEARINGS: readonly ScatterClearing[] = [
  { x0: 144, z0: 1220, x1: 196, z1: 1272 }, // Solničky
  { x0: 46, z0: 1251, x1: 149, z1: 1330 }, // the salt works
  { x0: 200, z0: 1424, x1: 240, z1: 1462 }, // the wreck
  { x0: 120, z0: 1024, x1: 150, z1: 1090 }, // Olšový průlaz, the first view over the flats
];
