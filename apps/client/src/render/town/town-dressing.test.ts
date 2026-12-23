/** M6.3 art review, second round: joints of garden walls, ivy around openings, the forge, the washing. */
import type { MapProp } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { wallJoints } from './wall-joints';
import { ivyPieces } from './ivy';
import { KitWriter, TOWN_SURFACES } from './kit-writer';
import { buildTownBuilding } from './building-kit';
import { PropSink } from './prop-sink';
import { addSmallProp, smallPropBaseY } from './small-props';
import { drawGuildEmblem, GUILD_EMBLEMS, guildEmblemOf } from './guild-emblems';
import { facesSquare, planTownBuildings, planTownSectors } from './town-plan';
import { forgeHearth } from './town-emitters';

const wall = (x: number, z: number, width: number, turned = false): MapProp => ({
  model: 'hedge',
  style: 'stone_base',
  x,
  z,
  rot: turned ? Math.PI / 2 : 0,
  scale: 1,
  width,
  depth: 0.6,
  height: 0.85,
});

/** World points of every pillar the pieces draw. */
function pillars(walls: MapProp[]): [number, number][] {
  const out: [number, number][] = [];
  for (const [prop, ends] of wallJoints(walls)) {
    const [cos, sin] = [Math.cos(prop.rot), Math.sin(prop.rot)];
    for (const { pillar } of ends)
      if (pillar)
        out.push([
          prop.x + pillar.x * cos + pillar.z * sin,
          prop.z - pillar.x * sin + pillar.z * cos,
        ]);
  }
  return out;
}

describe('garden walls', () => {
  it('stand one pillar where two pieces of a run meet', () => {
    const points = pillars([wall(2, 0, 4), wall(6, 0, 4), wall(10, 0, 4)]);
    expect(points.map(([x]) => Number(x.toFixed(2))).sort((a, b) => a - b)).toEqual([
      0.24, 4, 8, 11.76,
    ]);
  });

  it('share the corner pillar of two crossing pieces and end the stones there', () => {
    // Along x to (8, 0); along z from (8, 0.3).
    const walls = [wall(4, 0, 8), wall(8, 2.3, 4, true)];
    const points = pillars(walls);
    expect(points).toHaveLength(3);
    expect(points.some(([x, z]) => Math.hypot(x - 8, z) < 0.01)).toBe(true);
    const joints = wallJoints(walls);
    const second = joints.get(walls[1] as MapProp);
    // The second piece reaches the corner, too: no gap between its stones and the pillar.
    const reach = second?.map((end) => Math.abs(end.x)) ?? [];
    expect(Math.max(...reach)).toBeCloseTo(2.3, 5);
  });

  it('never stand two pillars closer than one is wide', () => {
    const points = pillars([
      wall(503.4, 1269.3, 4.8),
      wall(508.15, 1269.3, 4.77),
      wall(512.92, 1269.3, 4.77),
      wall(515.3, 1270.9, 2.6, true),
      wall(515.3, 1275.3, 2.6, true),
    ]);
    points.forEach(([x, z], i) =>
      points
        .slice(i + 1)
        .forEach(([a, b]) => expect(Math.hypot(a - x, b - z)).toBeGreaterThan(0.6)),
    );
  });
});

describe('ivy', () => {
  const area = { x0: 0, x1: 4, y0: 0, y1: 3 };

  it('leaves doors and windows free', () => {
    const holes = [
      { x0: 1, x1: 2, y0: 0, y1: 2 },
      { x0: 3, x1: 3.6, y0: 1, y1: 2 },
    ];
    const pieces = ivyPieces(area, holes);
    expect(pieces.length).toBeGreaterThan(3);
    for (const p of pieces) {
      expect(p.x1).toBeGreaterThan(p.x0);
      for (const o of holes) {
        const over =
          Math.min(p.x1, o.x1) - Math.max(p.x0, o.x0) > 1e-6 &&
          Math.min(p.y1, o.y1) - Math.max(p.y0, o.y0) > 1e-6;
        expect(over).toBe(false);
      }
    }
  });

  it('is one piece on a blind wall', () => {
    expect(ivyPieces(area, [])).toEqual([area]);
  });
});

describe('the forge', () => {
  it('burns in a recess that no post of the porch hides from the square', () => {
    const prop: MapProp = {
      model: 'smithy',
      x: 0,
      z: 0,
      rot: 0,
      scale: 1,
      width: 10,
      depth: 10.5,
      height: 8,
    };
    const plan = planTownBuildings(planTownSectors([prop])).get(prop);
    expect(plan).toBeDefined();
    if (!plan) return;
    const w = new KitWriter();
    buildTownBuilding(
      { plan, w, moving: null, far: false, foundation: 0, waterDrop: 0 },
      { y: 0, foundation: 0 },
    );
    const ember = TOWN_SURFACES.indexOf('ember');
    const fire: number[] = [];
    const posts: number[] = [];
    for (let i = 0; i < w.position.length / 3; i++) {
      const [x, y, z] = [w.position[i * 3], w.position[i * 3 + 1], w.position[i * 3 + 2]] as [
        number,
        number,
        number,
      ];
      if (Math.floor((w.data[i * 4] as number) / 16) === ember) fire.push(x);
      // The posts stand at the front edge of the porch, between knee and head height.
      else if (z > 4.6 && z < 5.2 && y > 0.4 && y < 1.7) posts.push(x);
    }
    const [from, to] = [Math.min(...fire), Math.max(...fire)];
    expect(posts.length).toBeGreaterThan(0);
    expect(posts.filter((x) => x > from + 0.1 && x < to - 0.1)).toEqual([]);
    // Sparks and light of `town-emitters.ts` rise from the same fire.
    expect(forgeHearth(prop).x).toBeGreaterThan(from);
    expect(forgeHearth(prop).x).toBeLessThan(to);
  });
});

describe('houses on the main square', () => {
  const house = (x: number, z: number, rot: number): MapProp => ({
    model: 'town_house',
    style: 'plaster',
    storeys: 2,
    x,
    z,
    rot,
    scale: 1,
    width: 8.5,
    depth: 8.5,
    height: 8,
  });
  const fountain: MapProp = { model: 'fountain', x: 520, z: 1308, rot: 0, scale: 1 };

  it('turn a dressed side to it, whichever way their front looks', () => {
    // Its front looks north (rot = PI), its back at the square; the second one stands a street farther.
    const [near, far] = [house(529, 1278.7, Math.PI), house(529, 1262, Math.PI)];
    const plans = planTownBuildings(planTownSectors([fountain, near, far]));
    expect(facesSquare(near, 2, fountain)).toBe(true);
    expect([0, 1, 2, 3].filter((s) => plans.get(near)?.onSquare(s as 0 | 1 | 2 | 3))).toEqual([2]);
    expect([0, 1, 2, 3].filter((s) => plans.get(far)?.onSquare(s as 0 | 1 | 2 | 3))).toEqual([]);
    // Cloth of the awning, steps and door exist on the back of the first one only.
    const cloth = (prop: MapProp) => {
      const plan = plans.get(prop);
      const w = new KitWriter();
      if (plan)
        buildTownBuilding(
          { plan, w, moving: null, far: false, foundation: 0, waterDrop: 0 },
          { y: 0, foundation: 0 },
        );
      let south = 0;
      for (let i = 0; i < w.position.length / 3; i++)
        if (
          Math.floor((w.data[i * 4] as number) / 16) === TOWN_SURFACES.indexOf('cloth') &&
          (w.position[i * 3 + 2] as number) > prop.z + 4
        )
          south++;
      return south;
    };
    expect(cloth(near)).toBeGreaterThan(0);
    expect(cloth(far)).toBe(0);
  });

  it('light the harbour front first', () => {
    const quay: MapProp = {
      model: 'quay_wall',
      x: 529,
      z: 1405,
      rot: 0,
      scale: 1,
      width: 12,
      depth: 1.5,
    };
    const [front, back] = [house(529, 1384, 0), house(529, 1340, 0)];
    const plans = planTownBuildings(planTownSectors([quay, front, back]));
    expect(plans.get(front)?.early).toBe(true);
    expect(plans.get(back)?.early).toBe(false);
  });
});

describe('guild signs', () => {
  it('show seven crafts, every emblem inside its board and facing out', () => {
    const seen = new Set(Array.from({ length: 70 }, (_, i) => guildEmblemOf(i / 70)));
    expect([...seen].sort()).toEqual([...GUILD_EMBLEMS].sort());
    expect(guildEmblemOf(1)).toBe('jug');
    for (const emblem of GUILD_EMBLEMS) {
      const w = new KitWriter();
      w.begin({ id: 1, x: 0, y: 0, z: 0, rot: 0 });
      drawGuildEmblem(w, emblem);
      expect(w.position.length, emblem).toBeGreaterThan(30);
      for (let i = 0; i < w.position.length; i += 3) {
        expect(Math.abs(w.position[i] as number), emblem).toBeLessThan(0.3);
        expect(Math.abs(w.position[i + 1] as number), emblem).toBeLessThan(0.3);
        expect(w.normal[i + 2], emblem).toBeCloseTo(1, 5);
      }
    }
  });
});

describe('small things of the second round', () => {
  const at = (prop: Partial<MapProp> & Pick<MapProp, 'model'>): MapProp => ({
    x: 480,
    z: 1400,
    rot: 0,
    scale: 1,
    ...prop,
  });
  const ground = { heightAt: () => 0, waterLevelAt: () => -1 };
  const triangles = (prop: MapProp, detail: 'near' | 'far' | 'low') => {
    const sink = new PropSink();
    addSmallProp(sink, prop, detail, ground);
    return sink.triangleCount;
  };

  it('stands the upturned boat on its trestles on every preset', () => {
    const boat = at({ model: 'boat', style: 'boat_upturned', width: 1.8, depth: 5, height: 1.2 });
    for (const detail of ['near', 'far', 'low'] as const) {
      const sink = new PropSink();
      addSmallProp(sink, boat, detail, ground);
      const y = sink.build()?.getAttribute('position');
      let [low, high] = [Infinity, -Infinity];
      for (let i = 0; i < (y?.count ?? 0); i++) {
        low = Math.min(low, y?.getY(i) ?? 0);
        high = Math.max(high, y?.getY(i) ?? 0);
      }
      expect(low, detail).toBeLessThan(0.05);
      expect(high, detail).toBeGreaterThan(0.9);
    }
  });

  it('shows the goods of the quay from afar, not the clutter of the streets', () => {
    expect(triangles(at({ model: 'clutter', style: 'crates' }), 'far')).toBeGreaterThan(0);
    expect(triangles(at({ model: 'clutter', style: 'crates', z: 1300 }), 'far')).toBe(0);
    expect(triangles(at({ model: 'clutter', style: 'cargo' }), 'low')).toBeGreaterThan(0);
    expect(triangles(at({ model: 'clutter', style: 'crates' }), 'low')).toBe(0);
  });

  it('scatters blossoms over a bed from afar instead of painting stripes', () => {
    const bed = at({ model: 'garden_bed', style: 'flowers', width: 5, depth: 1.4 });
    const sink = new PropSink();
    addSmallProp(sink, bed, 'far', ground);
    const geometry = sink.build();
    const color = geometry?.getAttribute('color');
    const position = geometry?.getAttribute('position');
    // Blossoms (not green, not wood) all over both axes of the bed, in several colours.
    const spots: [number, number][] = [];
    const tones = new Set<string>();
    for (let i = 0; i < (color?.count ?? 0); i++) {
      const [r, g, b] = [color?.getX(i) ?? 0, color?.getY(i) ?? 0, color?.getZ(i) ?? 0];
      if ((position?.getY(i) ?? 0) < 0.33 || g > Math.max(r, b) * 1.15 || r + g + b < 0.6) continue;
      spots.push([position?.getX(i) ?? 0, position?.getZ(i) ?? 0]);
      tones.add([r, g, b].map((c) => (c / Math.max(r, g, b)).toFixed(1)).join());
    }
    expect(tones.size).toBeGreaterThanOrEqual(2);
    for (const axis of [0, 1] as const) {
      const cells = new Set(spots.map((s) => Math.round(s[axis] * (axis === 0 ? 2 : 6))));
      expect(cells.size).toBeGreaterThanOrEqual(5);
    }
    expect(sink.triangleCount).toBeLessThan(260);
  });

  it('gives a free standing clothes line its own posts', () => {
    const between = at({ model: 'clothes_line', width: 5, height: 4 });
    const alone = at({ model: 'clothes_line', width: 5, height: 2.15 });
    const lowest = (prop: MapProp) => {
      const sink = new PropSink();
      addSmallProp(sink, prop, 'near', ground);
      const y = sink.build()?.getAttribute('position');
      return Math.min(...Array.from({ length: y?.count ?? 0 }, (_, i) => y?.getY(i) ?? 0));
    };
    expect(lowest(between)).toBeGreaterThan(1.5);
    expect(lowest(alone)).toBeLessThan(0.05);
  });

  it('keeps the big goods, which block the way, on every preset', () => {
    for (const style of ['inn_table', 'notice_board', 'barrel_stack', 'timber_stack'] as const)
      for (const detail of ['far', 'low'] as const)
        expect(
          triangles(
            at({ model: 'clutter', style, z: 1290, width: 4, depth: 2, height: 2.5 }),
            detail,
          ),
          `${style} ${detail}`,
        ).toBeGreaterThan(20);
  });

  it('lays a garden bed level on the highest ground at its edge', () => {
    const bed = at({ model: 'garden_bed', style: 'flowers', width: 5, depth: 1.4 });
    const bumpy = { heightAt: (x: number) => (x > 481 ? 0.1 : 0), waterLevelAt: () => NaN };
    expect(smallPropBaseY(bed, bumpy)).toBeCloseTo(0.05, 5);
    const steep = { heightAt: (x: number) => (x - 480) * 0.5, waterLevelAt: () => NaN };
    expect(smallPropBaseY(bed, steep)).toBeCloseTo(0.15, 5);
  });
});
