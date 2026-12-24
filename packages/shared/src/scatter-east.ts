/**
 * M6.4 (docs/milestones/M6.4.md §7): what grows on Vraní útesy and where nothing may grow. Part of ./scatter, the same rules
 * hold: map-gen blocks the trunks, the client draws them, so both read this list. Owner: W1.
 */
import type { GroundType } from '@ronnage/content-schema';
import type { ScatterClearing, ScatterPreset } from './scatter-types';

export const EAST_PRESETS: Readonly<Partial<Record<GroundType, ScatterPreset>>> = {
  grass: {
    fill: 0.04,
    grove: 0.1,
    kinds: [
      { kind: 'tree_pine', weight: 2, scale: [0.8, 1.2], blocks: 'trunk' },
      { kind: 'tree_twisted', weight: 2, scale: [0.8, 1.2], blocks: 'trunk' },
      { kind: 'bush', weight: 3, scale: [0.6, 1.1], blocks: 'none' },
      { kind: 'rock_large', weight: 1, scale: [0.8, 1.3], blocks: 'round', radiusM: 1.2 },
      { kind: 'rock_small', weight: 2, scale: [0.8, 1.5], blocks: 'round', radiusM: 0.5 },
    ],
  },
  forest: {
    fill: 0.12,
    kinds: [
      { kind: 'tree_pine', weight: 5, scale: [0.9, 1.4], blocks: 'trunk' },
      { kind: 'tree_twisted', weight: 2, scale: [0.9, 1.3], blocks: 'trunk' },
      { kind: 'bush', weight: 3, scale: [0.7, 1.2], blocks: 'none' },
    ],
  },
  heath: {
    fill: 0.05,
    kinds: [
      { kind: 'bush', weight: 5, scale: [0.6, 1.1], blocks: 'none' },
      { kind: 'rock_small', weight: 2, scale: [0.8, 1.6], blocks: 'round', radiusM: 0.5 },
    ],
  },
};

export const EAST_CLEARINGS: readonly ScatterClearing[] = [
  { x0: 758, z0: 1334, x1: 810, z1: 1386 }, // Podmajáčí
  { x0: 930, z0: 1382, x1: 964, z1: 1416 }, // Vraní kruh
  { x0: 898, z0: 1228, x1: 926, z1: 1256 }, // the stone in the wind
  { x0: 944, z0: 1448, x1: 992, z1: 1496 }, // room for the fight with Bouřný tur
  { x0: 818, z0: 1024, x1: 850, z1: 1090 }, // Popelný průsmyk, the first view over the sea
];
