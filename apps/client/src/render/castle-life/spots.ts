/**
 * H1 (docs/modules/client-castle-life.md „Nálezy“): what one can lay a hand on in the castle: the bell of the outer gate, the orders at the inner one, Nikdo, and nine
 * embrasures. No list and no counter; the server knows nothing of them. Pure.
 */
import { CASTLE } from '@ronnage/shared';
import type { Spot } from '../../input/spot-visit';
import { castleHook } from '../town/castle-hooks';
import type { Sight } from './sights';
import { ORDERS } from './things';

export interface CastleSpot extends Spot {
  /** Index in `PICK_IDS.castle`. */
  readonly index: number;
  readonly kind: 'bell' | 'orders' | 'nobody' | 'sight';
  /** The thing itself, somewhere beside the place one stands at: its foot, and how high it is (m). */
  readonly thing: {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly high: number;
  };
  /** Of an embrasure. */
  readonly sight?: Sight;
}

export function castleSpots(sights: readonly Sight[]): CastleSpot[] {
  const [bell, nobody] = [castleHook('bell'), castleHook('head_of_table')];
  const { court, walk, x, z } = CASTLE;
  const spots: Omit<CastleSpot, 'index'>[] = [
    {
      ...{ id: 'bell', kind: 'bell', x: 897.75, z: 588.25, useRadiusM: 2 },
      thing: { x: bell.x, y: bell.y - 1.6, z: bell.z, high: 1.6 },
    },
    {
      ...{ id: 'orders', kind: 'orders', x: x + 1.75, z: z + CASTLE.halfZ + 4, useRadiusM: 2.2 },
      thing: { x: ORDERS.x, y: ORDERS.y - 0.7, z: ORDERS.z, high: 1.4 },
    },
    {
      ...{ id: 'nobody', kind: 'nobody', x: x + 7.25, z: z - 20.75, useRadiusM: 2 },
      thing: { x: nobody.x, y: nobody.y, z: nobody.z, high: 2.4 },
    },
    ...sights.map((sight): Omit<CastleSpot, 'index'> => ({
      ...{ id: sight.id, kind: 'sight', ...sight.before, useRadiusM: 1.5, sight },
      thing: { ...sight.at, y: court + walk, high: 1.5 },
    })),
  ];
  return spots.map((spot, index) => ({ index, ...spot }));
}
