/**
 * M6.3 town kit (docs/milestones/M6.3.md §16.2): how a kit prop meets the ground. The floor of a
 * house lies at the street in front of its door, its plinth reaches down to the lowest corner, so
 * nothing floats and no door is buried on sloping ground. Pure.
 */
import type { GroundLine } from './kit-parts';
import type { TownBuildingPlan } from './town-plan';
import type { TownContext } from './types';

/** Heights are sampled this far outside the walls (m). */
const OUTSIDE_M = 0.4;
/** A quay wall reads its ground this far inside its ends (m). */
const EDGE_INSET_M = 0.6;

export function groundLineOf(
  plan: TownBuildingPlan,
  terrain: Pick<TownContext, 'heightAt' | 'waterLevelAt'>,
): Required<GroundLine> {
  const { prop } = plan;
  const cos = Math.cos(prop.rot);
  const sin = Math.sin(prop.rot);
  const hw = plan.width / 2;
  const hd = plan.depth / 2;
  const x = (u: number, v: number) => prop.x + u * cos + v * sin;
  const z = (u: number, v: number) => prop.z - u * sin + v * cos;
  const at = (u: number, v: number) => terrain.heightAt(x(u, v), z(u, v));
  const water = (y: number, u: number, v: number) => {
    const level = terrain.waterLevelAt(x(u, v), z(u, v));
    return Number.isFinite(level) ? Math.max(y - level, 0) : 1;
  };
  const corners = [-1, 1].flatMap((su) =>
    [-1, 1].map((sv) => at(su * (hw + OUTSIDE_M), sv * (hd + OUTSIDE_M))),
  );
  const line = (y: number, extra: Partial<GroundLine> = {}): Required<GroundLine> => ({
    y,
    foundation: Math.max(y - Math.min(...corners), 0),
    waterDrop: 0,
    slope: 0,
    ...extra,
  });
  switch (prop.model) {
    case 'quay_wall': {
      // Beside a pier ramp the coping follows the way down.
      // Read a little inside: the corners of a pier's end already hang over the dredged bed.
      const reach = Math.max(hw - EDGE_INSET_M, hw * 0.5);
      const [a, b] = [at(-reach, -hd - 1), at(reach, -hd - 1)];
      const y = (a + b) / 2;
      return line(y, {
        slope: (b - a) / (2 * reach),
        foundation: 0,
        waterDrop: water(y, 0, hd + 1.5),
      });
    }
    case 'dock':
    case 'waystone':
      return line(at(0, 0), { foundation: 0 });
    case 'bridge': {
      const y = Math.max(at(-hw * 0.9, 0), at(hw * 0.9, 0));
      return line(y, { waterDrop: water(y, 0, hd + 1) });
    }
    case 'town_wall': {
      const [a, b] = [at(-hw, 0), at(hw, 0)];
      const y = (a + b) / 2;
      const low = Math.min(...corners);
      return line(y, {
        slope: (b - a) / plan.width,
        foundation: Math.max(Math.min(a, b) - low, 0),
      });
    }
    case 'town_house':
    case 'inn':
    case 'warehouse':
    case 'shed':
      return line(
        (at(-hw * 0.6, hd + OUTSIDE_M) + at(0, hd + OUTSIDE_M) + at(hw * 0.6, hd + OUTSIDE_M)) / 3,
      );
    default:
      return line(at(0, 0));
  }
}
