/** P1 (docs/milestones/T1.md §7.4, 5–9): what floats, stands, runs and waits on the shoals. */
import { existsSync, readFileSync } from 'node:fs';
import type { ContentBundle, MapProp } from '@ronnage/content-schema';
import { openTideGround } from '@ronnage/shared';
import { Matrix4, MeshLambertMaterial, RingGeometry, Scene, Vector3, type Mesh } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { installFakeDocument } from '../../ui/admin/test-dom';
import { MoveMarker } from '../move-marker';
import { PlayerFigures } from '../players';
import { SelectionRing } from '../selection';
import { MIRROR_LIFT_M, planBoatMirrors, SHALLOW_M } from '../town/boat-mirrors';
import { planTownSectors } from '../town/town-plan';
import { boatPose, driestM, riseOf, TidalBoats, tidalBoats } from './boats';
import { CarryRing } from './carry-ring';
import { CrabLife } from './crabs';
import { bellAngle, MAST, mastInTheWay, standsLow, STONE } from './landmarks';
import { rockOf } from './ride-plank';
import { LOOK } from './sheet-material';
import { floatAt, setSea } from './surface';

describe('boats', () => {
  const boat = (style: string, x: number): MapProp =>
    ({ model: 'boat', style, x, z: 0, rot: 0 }) as unknown as MapProp;

  it('float with the tide, but not upturned ones and not where the sea stands still', () => {
    const props = [boat('boat_small', 1), boat('boat_upturned', 1), boat('boat_small', 0)];
    expect(tidalBoats(props, (x) => x)).toEqual([props[0]]);
  });

  it('lie at low water, are righted by the sea before it lifts them, and never sink into the sand', () => {
    const [ground, keel] = [-0.7, 0.4];
    const low = boatPose(-1, ground, keel);
    const high = boatPose(-0.3, ground, keel);
    expect(low.afloat).toBe(0);
    expect(low.y).toBeCloseTo(-0.47);
    expect(high).toEqual({ y: -0.3, afloat: 1 });
    for (let level = -1; level <= -0.3; level += 0.01) {
      const { afloat, y } = boatPose(level, ground, keel);
      expect(y).toBeGreaterThanOrEqual(low.y);
      if (y > low.y) expect(afloat).toBe(1);
    }
  });
});

describe('a boat that swims', () => {
  it('has no water inside, at the lowest point of a wave neither', () => {
    expect(driestM()).toBeGreaterThan(0);
  });

  it('leaves its image on the water at every level, never inside of it', () => {
    const [low, high] = [-1, -0.3];
    const props = (['boat_small', 'boat_sail'] as const).map((style, i) => {
      const [width, depth, height] = i === 0 ? [2, 5, 1.5] : [4, 13, 12];
      return {
        ...{ model: 'boat', style, x: i * 30, z: 0, rot: 0, scale: 1 },
        width,
        depth,
        height,
      };
    }) as unknown as MapProp[];
    const ground = { heightAt: () => -0.7, riseAt: () => 1 };
    const boats = new TidalBoats(props, ground, new MeshLambertMaterial(), {} as never);
    const matrix = new Matrix4();
    const middle = new Vector3();
    for (let level = low; level <= high + 0.001; level += 0.02) {
      for (let timeS = 0; timeS < 12; timeS += 0.5) {
        boats.update({ x: 0, z: 0 }, () => level, timeS, false);
        const film = boats.mirrors!.position.y + MIRROR_LIFT_M;
        expect(film).toBeCloseTo(level, 6);
        // The floor of the small boat, 2 cm under the line it was built to swim at.
        boats.mesh.getMatrixAt(0, matrix);
        expect(middle.set(0, -0.02, 0).applyMatrix4(matrix).y).toBeGreaterThan(film);
      }
    }
    // At low water it lies under the sand.
    boats.update({ x: 0, z: 0 }, () => low, 0, false);
    expect(boats.mirrors!.position.y).toBeLessThan(ground.heightAt());
    boats.dispose();
  });
});

describe('whoever asks for the water', () => {
  it('gets the drawn surface only where it covers the ground, of its own scene', () => {
    const [scene, other] = [new Scene(), new Scene()];
    expect(floatAt(scene, 0, 0, -0.7)).toBeNull();
    setSea(scene, () => -0.3);
    expect(floatAt(scene, 0, 0, -0.7)).toBe(-0.3);
    expect(floatAt(scene, 0, 0, -0.35)).toBeCloseTo(-0.35 + LOOK.liftM);
    expect(floatAt(scene, 0, 0, 0)).toBeNull();
    expect(floatAt(other, 0, 0, -0.7)).toBeNull();
    setSea(scene, null);
    expect(floatAt(scene, 0, 0, -0.7)).toBeNull();
  });
});

describe('marks on the ground', () => {
  /** Over the water of the shoals (2) and of a fight (2.4), under the places of a fight (from 2.5). */
  const OVER = 2.45;
  const rings = (scene: Scene) => {
    const found: Mesh[] = [];
    scene.traverse((one) => {
      if ((one as Mesh).geometry instanceof RingGeometry) found.push(one as Mesh);
    });
    return found.map(({ renderOrder }) => renderOrder);
  };

  it('of the target: over the water that covers the ground, on dry land as ever', () => {
    const scene = new Scene();
    const ring = new SelectionRing(scene);
    const at = { x: 0, y: -0.7, z: 0, radius: 1 };
    ring.place(at, 'mob', 0);
    expect(rings(scene)).toEqual([1]);
    let level = -0.3;
    setSea(scene, () => level);
    ring.place(at, 'mob', 0);
    expect(rings(scene)).toEqual([OVER]);
    // Somebody the current carries floats over the bed.
    ring.place({ ...at, y: -0.21 }, 'player', 0, -0.7);
    expect(rings(scene)).toEqual([OVER]);
    // A step higher it is dry, and so is everything once the water is gone.
    ring.place({ ...at, y: -0.2 }, 'mob', 0);
    expect(rings(scene)).toEqual([1]);
    level = -1;
    ring.place(at, 'mob', 0);
    expect(rings(scene)).toEqual([1]);
  });

  it('of the own character: over the water too, and nobody else has one', () => {
    installFakeDocument();
    const scene = new Scene();
    const registry = { model: () => Promise.reject(new Error('none')), peekModel: () => null };
    const figures = new PlayerFigures(
      scene,
      () => '#888888',
      (key: string) => key,
      { registry, catalog: null, itemCatalog: null, models: false } as never,
    );
    const come = (id: number, more: object = {}) => {
      const place = { id, name: `P${id}`, classId: 'class.warden', x: 0, z: 0, heading: 0 };
      figures.upsert({ ...place, appearance: '', weapon: '', offhand: '', ...more } as never, 0);
    };
    come(1);
    come(2);
    figures.setSelf(1);
    let level = -1;
    setSea(scene, () => level);
    const shown = () => {
      figures.update(0.016, 0, null, () => -0.7);
      const found: number[] = [];
      scene.traverse((one) => {
        const mesh = one as Mesh;
        if (mesh.visible && mesh.geometry instanceof RingGeometry) found.push(mesh.renderOrder);
      });
      return found;
    };
    expect(shown()).toEqual([1]);
    level = -0.3;
    expect(shown()).toEqual([OVER]);
    // A current carries him: no hoop around the plank.
    come(1, { ride: true });
    expect(shown()).toEqual([1]);
    come(1);
    expect(shown()).toEqual([OVER]);
    level = -1;
    expect(shown()).toEqual([1]);
    figures.clear();
  });

  it('of a tap: over the water too, also when it comes only while the mark stands', () => {
    const scene = new Scene();
    const marker = new MoveMarker(scene);
    let level = -1;
    setSea(scene, () => level);
    marker.show(5, 5, -0.7);
    marker.update(0.016);
    expect(rings(scene)).toEqual([2, 2]);
    level = -0.6;
    marker.update(0.016);
    expect(rings(scene)).toEqual([OVER, OVER]);
    marker.moveTo(6, 5, 0.4);
    marker.update(0.016);
    expect(rings(scene)).toEqual([2, 2]);
  });
});

describe('the bell', () => {
  it('gives way when its mast stands between the camera and the figure, and only then', () => {
    const foot = 2;
    // The usual camera, south-east of him, and he under the bell beside Čeněk.
    const from = (x: number, z: number) => ({
      camera: { x: x + 13, y: 22, z: z + 13 },
      figure: { x, y: foot, z },
    });
    const hides = (x: number, z: number) => {
      const { camera, figure } = from(x, z);
      return mastInTheWay(camera, figure, foot);
    };
    expect(hides(441, 1668)).toBe(true);
    expect(hides(MAST.x - 6, MAST.z - 6)).toBe(true);
    // Before it, far beside it, and with a camera that looks over its top.
    expect(hides(MAST.x + 4, MAST.z + 4)).toBe(false);
    expect(hides(MAST.x + 8, MAST.z - 8)).toBe(false);
    const high = { x: MAST.x + 20, y: 60, z: MAST.z + 20 };
    expect(mastInTheWay(high, { x: MAST.x - 5, y: foot, z: MAST.z - 5 }, foot)).toBe(true);
    expect(mastInTheWay(high, { x: MAST.x - 40, y: foot, z: MAST.z - 40 }, foot)).toBe(false);
  });

  it('hangs still without a warning, swings with it and comes to rest', () => {
    expect([bellAngle(null), bellAngle(-5), bellAngle(0)]).toEqual([0, 0, 0]);
    const swing = Array.from({ length: 80 }, (_, i) => Math.abs(bellAngle(i * 50)));
    expect(Math.max(...swing)).toBeGreaterThan(0.4);
    expect(Math.abs(bellAngle(90_000))).toBeLessThan(0.01);
  });
});

describe('crabs', () => {
  const run = (life: CrabLife, seconds: number, self: { x: number; z: number }, bare = true) => {
    for (let t = 0; t < seconds; t += 0.05) life.update(0.05, self, () => bare);
  };
  const out = (life: CrabLife) => life.crabs.filter((crab) => crab.out > 0);

  it('live round the figure and run from its feet', () => {
    const life = new CrabLife();
    run(life, 4, { x: 0, z: 0 });
    expect(out(life)).toHaveLength(life.crabs.length);
    const crab = life.crabs[0]!;
    const at = { x: crab.x + 1, z: crab.z };
    run(life, 2, at);
    expect(Math.hypot(crab.x - at.x, crab.z - at.z)).toBeGreaterThan(3.2);
    run(life, 8, { x: 200, z: 0 });
    for (const { x, z } of out(life)) expect(Math.hypot(x - 200, z)).toBeLessThan(19);
  });

  it('are gone under the water', () => {
    const life = new CrabLife();
    run(life, 4, { x: 0, z: 0 });
    run(life, 2, { x: 0, z: 0 }, false);
    expect(out(life)).toEqual([]);
  });
});

describe('the four seconds', () => {
  it('fill the ring towards the way of the current and are gone at once', () => {
    const ring = new CarryRing();
    const at = { x: 1, y: -0.3, z: 2 };
    ring.update(at, 0);
    expect(ring.mesh.visible).toBe(false);
    ring.show({ dir: 1.2, remainingMs: 4000 }, undefined, 1000);
    ring.update(at, 3000);
    expect(ring.mesh.visible).toBe(true);
    expect(ring.mesh.rotation.y).toBe(1.2);
    expect(ring.mesh.material.uniforms.uFill!.value).toBeCloseTo(0.5);
    ring.update(null, 3100);
    expect(ring.mesh.visible).toBe(false);
    ring.show(null);
    ring.update(at, 3200);
    expect(ring.mesh.visible).toBe(false);
    // It warns, so nobody leaves it out while its shader is made.
    expect(ring.mesh.material.userData.mustBeSeen).toBe(true);
    ring.dispose();
  });

  it('go on in a bend: the arrow turns, the ring keeps what it has, and nobody is told again', () => {
    const ring = new CarryRing();
    const at = { x: 0, y: 0, z: 0 };
    const say = vi.fn(() => null);
    const fill = (nowMs: number) => {
      ring.update(at, nowMs);
      return ring.mesh.material.uniforms.uFill!.value as number;
    };
    ring.show({ dir: 1, remainingMs: 4000 }, say, 0);
    expect(fill(2400)).toBeCloseTo(0.6);
    // On its way a message may take as long as it likes.
    ring.show({ dir: 1.5, remainingMs: 1600 }, say, 2900);
    expect(ring.mesh.rotation.y).toBe(1.5);
    expect([fill(2900), fill(4000)]).toEqual([expect.closeTo(0.725), 1]);
    expect(say).toHaveBeenCalledTimes(1);
    // A current that turned round begins anew, and so does the next wait.
    ring.show({ dir: -1.5, remainingMs: 4000 }, say, 3000);
    expect([fill(3000), say.mock.calls.length]).toEqual([0, 2]);
    ring.show(null);
    ring.show({ dir: 1, remainingMs: 1000 }, say, 9000);
    expect([fill(9000), fill(9500), say.mock.calls.length]).toEqual([0, 0.5, 3]);
    ring.dispose();
  });
});

describe('a ride', () => {
  it('rocks only a little', () => {
    for (let ms = 0; ms < 9000; ms += 100) {
      const { pitch, roll } = rockOf(ms);
      expect(Math.max(Math.abs(pitch), Math.abs(roll))).toBeLessThan(0.07);
    }
  });
});

const BUNDLE_URL = new URL('../../../../../content/dist/content.bundle.json', import.meta.url);
describe.skipIf(!existsSync(BUNDLE_URL))('on the real map', () => {
  const { balance, maps, zones } = JSON.parse(readFileSync(BUNDLE_URL, 'utf8')) as ContentBundle;
  const scene = maps['map.greenhollow']!;
  const { tide } = Object.values(zones).find(({ id }) => id === 'zone.greenhollow')!;
  const ground = openTideGround(scene, tide!, balance.tide!)!;

  it('the town leaves exactly the boats of the tide out', () => {
    const rise = riseOf(scene)!;
    const ours = tidalBoats(scene.props, rise);
    expect(ours).toEqual(tidalBoats(scene.props, (x, z) => ground.riseAt(x, z)));
    expect(ours).toHaveLength(12);
    // The harbour of Kotvín knows no tide.
    expect(ours.every(({ z }) => z > 1536)).toBe(true);
  });

  it('every boat has its whole image at high water, and those on the sand none at low water', () => {
    const [low, high] = tide!.sea_m;
    const beds = planBoatMirrors(
      planTownSectors(tidalBoats(scene.props, riseOf(scene)!)),
      () => 0,
      (x, z) => ground.heightAt(x, z),
    ).map(({ bed }) => bed!);
    expect(beds).toHaveLength(8);
    for (const bed of beds) expect(high - bed).toBeGreaterThan(SHALLOW_M.whole);
    // Only the ferry lies in the open sea.
    expect(beds.filter((bed) => low - bed > SHALLOW_M.none)).toHaveLength(1);
  });

  it('mast and stone stand on the ground the map closes for them', () => {
    for (const { x, z } of standsLow(ground, 2.2)) {
      const post = Math.min(
        ...[-1, 1].map((side) =>
          Math.max(Math.abs(x - MAST.x - side * MAST.spread), Math.abs(z - MAST.z)),
        ),
      );
      const stone = Math.max(Math.abs(x - STONE.x), Math.abs(z - STONE.z));
      expect(Math.min(post - MAST.radius, stone - STONE.radius)).toBeLessThan(0.06);
    }
  });
});
