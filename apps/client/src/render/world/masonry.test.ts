import type { MapProp } from '@ronnage/content-schema';
import { Euler, Matrix4, Quaternion, Vector3, type BufferGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import {
  CAP_M,
  FOUNDATION_M,
  MASONRY_REPEAT_M,
  TRIM_BANDS,
  TRIM_BRICK_COURSES,
  buildMasonry,
  foundationDepth,
  gateBanners,
  gateLayout,
  gateShape,
  merlonLayout,
  portcullisBars,
  wallShape,
  type MasonryBox,
} from './masonry';

const BATTLEMENTS = { merlon_m: 0.9, height_m: 0.6, gap_m: 0.7 };

function wall(x: number, width: number, rot = 0): MapProp {
  return { model: 'wall', x, z: 0, rot, scale: 1, width, depth: 1, height: 3.5 };
}

const gate: MapProp = {
  model: 'gate',
  x: 0,
  z: 0,
  rot: 0,
  scale: 1,
  width: 8,
  depth: 1.2,
  height: 5,
};

function at(x: number, z: number, rot = 0): Matrix4 {
  return new Matrix4().compose(
    new Vector3(x, 0, z),
    new Quaternion().setFromEuler(new Euler(0, rot, 0)),
    new Vector3(1, 1, 1),
  );
}

/** Vertices of the triangles whose normal is `normal` (± 1e-3). */
function faceVertices(geometry: BufferGeometry, normal: Vector3): number[] {
  const normals = geometry.getAttribute('normal');
  const found: number[] = [];
  for (let i = 0; i < normals.count; i++) {
    if (
      Math.abs(normals.getX(i) - normal.x) < 1e-3 &&
      Math.abs(normals.getY(i) - normal.y) < 1e-3 &&
      Math.abs(normals.getZ(i) - normal.z) < 1e-3
    ) {
      found.push(i);
    }
  }
  return found;
}

function range(values: number[]): number {
  return Math.max(...values) - Math.min(...values);
}

describe('merlonLayout', () => {
  it('fits whole merlon periods with half gaps at both ends', () => {
    const { width, centers } = merlonLayout(12, BATTLEMENTS);
    expect(centers).toHaveLength(8);
    expect(width).toBeCloseTo(1.5 * (0.9 / 1.6));
    expect(centers[0]).toBeCloseTo(-6 + 0.75);
    expect(centers[7]).toBeCloseTo(6 - 0.75);
    for (let i = 1; i < centers.length; i++) {
      expect((centers[i] as number) - (centers[i - 1] as number)).toBeCloseTo(1.5);
    }
  });

  it('keeps at least one merlon and nothing for an empty top', () => {
    expect(merlonLayout(0.5, BATTLEMENTS).centers).toEqual([0]);
    expect(merlonLayout(0, BATTLEMENTS).centers).toEqual([]);
  });
});

describe('wallShape', () => {
  it('builds body, plinth, cap course and two rows of merlons', () => {
    const shape = wallShape(wall(0, 12), BATTLEMENTS, 0.5);
    const merlons = shape.boxes.filter((box) => box.y >= 3.5 - 1e-6);
    expect(merlons).toHaveLength(16);
    expect(new Set(merlons.map((box) => Math.sign(box.z)))).toEqual(new Set([-1, 1]));
    for (const merlon of merlons) {
      expect(merlon.height).toBe(0.6);
      // Flush with the wall faces, inside the cap overhang.
      expect(Math.abs(merlon.z) + merlon.depth / 2).toBeCloseTo(0.5);
    }
    const cap = shape.boxes.find((box) => box.key === 'cap') as MasonryBox;
    expect(cap.y + cap.height).toBeCloseTo(3.5);
    expect(cap.depth).toBeGreaterThan(1);
    expect(cap.band).toEqual(TRIM_BANDS.slab);
    // The foundation reaches below the ground.
    expect(Math.min(...shape.boxes.map((box) => box.y))).toBeCloseTo(-0.5);
    expect(wallShape(wall(0, 12), undefined).boxes.every((box) => box.y < 3.5)).toBe(true);
  });
});

describe('buildMasonry', () => {
  it('merges every wall into one geometry per material', () => {
    const items = [0, 12, 24].map((x) => ({
      shape: wallShape(wall(x, 12), BATTLEMENTS),
      world: at(x, 0),
    }));
    const geometries = buildMasonry(items);
    expect([...geometries.keys()].sort()).toEqual(['cap', 'wall']);
    for (const geometry of geometries.values()) {
      for (const name of ['position', 'normal', 'uv', 'color']) {
        expect(geometry.getAttribute(name), name).toBeDefined();
      }
    }
  });

  it('tiles the texture in world metres without stretching a long wall', () => {
    const long = buildMasonry([{ shape: wallShape(wall(0, 36), undefined), world: at(0, 0) }]);
    const body = long.get('wall') as BufferGeometry;
    const uv = body.getAttribute('uv');
    const front = faceVertices(body, new Vector3(0, 0, 1));
    const us = front.map((i) => uv.getX(i));
    // The front face spans the 36 m body and the 36 m plinth: 36 / 2.5 repeats along u.
    expect(range(us)).toBeCloseTo(36 / MASONRY_REPEAT_M.wall);
    // v = world height / repeat (from the foundation to the cap course).
    const vs = front.map((i) => uv.getY(i));
    expect(range(vs)).toBeCloseTo((3.5 - CAP_M + FOUNDATION_M) / MASONRY_REPEAT_M.wall);
  });

  it('continues the pattern across neighbouring walls', () => {
    const geometry = buildMasonry([
      { shape: wallShape(wall(-6, 12), undefined), world: at(-6, 0) },
      { shape: wallShape(wall(6, 12), undefined), world: at(6, 0) },
    ]).get('wall') as BufferGeometry;
    const position = geometry.getAttribute('position');
    const uv = geometry.getAttribute('uv');
    const atJoint = new Set<number>();
    for (const i of faceVertices(geometry, new Vector3(0, 0, 1))) {
      if (Math.abs(position.getX(i)) < 1e-4) atJoint.add(Math.round(uv.getX(i) * 1e4));
    }
    // Both walls give the joint the same u.
    expect(atJoint.size).toBe(1);
  });

  it('maps the cap course onto the slab band of the trim sheet', () => {
    const cap = buildMasonry([
      { shape: wallShape(wall(0, 12), undefined), world: at(3, 7, 1) },
    ]).get('cap') as BufferGeometry;
    const uv = cap.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) {
      expect(uv.getY(i)).toBeGreaterThanOrEqual(TRIM_BANDS.slab[0] - 1e-6);
      expect(uv.getY(i)).toBeLessThanOrEqual(TRIM_BANDS.slab[1] + 1e-6);
    }
  });

  it('winds every face outwards', () => {
    const geometry = buildMasonry([
      {
        shape: {
          boxes: [{ key: 'wall', x: 0, y: 0, z: 0, width: 2, height: 2, depth: 2 }],
          pyramids: [],
        },
        world: at(0, 0),
      },
    ]).get('wall') as BufferGeometry;
    const position = geometry.getAttribute('position');
    const normal = geometry.getAttribute('normal');
    const centre = new Vector3(0, 1, 0);
    const p = new Vector3();
    const n = new Vector3();
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i).sub(centre);
      n.fromBufferAttribute(normal, i);
      expect(p.dot(n)).toBeGreaterThan(0);
    }
    expect(position.count).toBe(36);
  });
});

describe('stone courses (missing wall texture)', () => {
  it('cuts wall boxes at world course heights and maps the brick band on every slice', () => {
    const shape = wallShape(wall(0, 12), BATTLEMENTS, 0.5);
    // Origin 0.37 m up: courses are aligned to world heights, not to the wall.
    const world = at(0, 0).setPosition(0, 0.37, 0);
    const plain = buildMasonry([{ shape, world }]).get('wall') as BufferGeometry;
    const cut = buildMasonry([{ shape, world }], { wallCourses: TRIM_BRICK_COURSES }).get(
      'wall',
    ) as BufferGeometry;
    expect(cut.getAttribute('position').count).toBeGreaterThan(
      plain.getAttribute('position').count,
    );
    const position = cut.getAttribute('position');
    const uv = cut.getAttribute('uv');
    const [v0, v1] = TRIM_BANDS.bricks;
    const normals = cut.getAttribute('normal');
    for (let i = 0; i < uv.count; i++) {
      expect(uv.getY(i)).toBeGreaterThanOrEqual(v0 - 1e-6);
      expect(uv.getY(i)).toBeLessThanOrEqual(v1 + 1e-6);
      if (Math.abs(normals.getY(i)) > 0.5) continue;
      // On side faces v follows the world height within its 1.2 m course (a course boundary
      // is the top of one slice and the bottom of the next).
      const inCourse = (((position.getY(i) / 1.2) % 1) + 1) % 1;
      const atBoundary = inCourse < 1e-4 || inCourse > 1 - 1e-4;
      if (atBoundary) {
        expect(Math.min(Math.abs(uv.getY(i) - v0), Math.abs(uv.getY(i) - v1))).toBeLessThan(1e-4);
      } else {
        expect(uv.getY(i)).toBeCloseTo(v0 + inCourse * (v1 - v0), 4);
      }
    }
    // The cap keeps its slab band.
    const cap = buildMasonry([{ shape, world }], { wallCourses: TRIM_BRICK_COURSES }).get(
      'cap',
    ) as BufferGeometry;
    expect(cap.getAttribute('uv').getY(0)).toBeGreaterThanOrEqual(TRIM_BANDS.slab[0] - 1e-6);
  });
});

describe('gate', () => {
  it('keeps the opening as wide as the prop and walkable under the lintel', () => {
    const layout = gateLayout(gate);
    expect(layout.opening).toBe(8);
    expect(layout.towerX[1] - layout.towerSize / 2).toBeGreaterThanOrEqual(4);
    expect(layout.towerX[1] - layout.towerSize / 2).toBeLessThan(4.2);
    expect(layout.towerX[0]).toBeCloseTo(-layout.towerX[1]);
    expect(layout.lintelBottom).toBeGreaterThan(3);
    expect(layout.towerTop).toBeGreaterThan(gate.height!);
    const shape = gateShape(gate, BATTLEMENTS, 0.4);
    for (const box of [...shape.boxes, ...portcullisBars(layout)]) {
      const intoOpening = Math.abs(box.x) - box.width / 2 < 4 - 1e-6;
      // Anything over the opening hangs above walking height.
      if (intoOpening) expect(box.y, box.key).toBeGreaterThanOrEqual(2.5);
    }
  });

  it('puts pyramid roofs on both towers and battlements on the lintel', () => {
    const layout = gateLayout(gate);
    const shape = gateShape(gate, BATTLEMENTS);
    expect(shape.pyramids.map((roof) => roof.x)).toEqual([...layout.towerX]);
    for (const roof of shape.pyramids) {
      expect(roof.y).toBeCloseTo(layout.towerTop);
      expect(roof.base).toBeGreaterThan(layout.towerSize);
    }
    const merlons = shape.boxes.filter(
      (box) => box.key === 'wall' && box.y >= layout.lintelTop - 1e-6,
    );
    expect(merlons.length).toBe(2 * merlonLayout(8, BATTLEMENTS).centers.length);
    expect(buildMasonry([{ shape, world: at(0, 0) }]).has('roof')).toBe(true);
  });

  it('raises the portcullis into the lintel and stretches it over the opening', () => {
    const layout = gateLayout(gate);
    const { y, height, width } = layout.portcullis;
    expect(y).toBeCloseTo(2.6);
    expect(width).toBe(8);
    expect(y + height).toBeLessThan(layout.lintelTop);
    expect(y + height).toBeGreaterThan(layout.lintelBottom);
    const bars = portcullisBars(layout);
    expect(bars.every((bar) => bar.key === 'iron')).toBe(true);
    expect(
      buildMasonry([{ shape: { boxes: bars, pyramids: [] }, world: at(0, 0) }]).has('iron'),
    ).toBe(true);
  });

  it('hangs a banner on both faces of each tower', () => {
    const layout = gateLayout(gate);
    const banners = gateBanners(layout);
    expect(banners).toHaveLength(4);
    for (const banner of banners) {
      expect(Math.abs(banner.z)).toBeCloseTo(layout.towerSize / 2);
      expect(banner.yaw).toBeCloseTo(banner.z > 0 ? 0 : Math.PI);
      expect(banner.y + banner.height).toBeLessThan(layout.towerTop);
    }
  });
});

describe('foundationDepth', () => {
  it('reaches below the lowest ground sample', () => {
    expect(foundationDepth(10, [10.2, 9.4, 10])).toBeCloseTo(0.6 + FOUNDATION_M);
    expect(foundationDepth(10, [])).toBeCloseTo(FOUNDATION_M);
  });
});
