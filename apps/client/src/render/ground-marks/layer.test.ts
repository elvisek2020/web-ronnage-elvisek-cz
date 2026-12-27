import { FxGroundSchema } from '@ronnage/content-schema';
import type { GroundMarkMessage, GroundMarkShape } from '@ronnage/protocol';
import { insideMark } from '@ronnage/shared';
import { Scene, ShaderLib, type Mesh, type ShaderMaterial, type Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { GroundMarks } from '../../fights/ground-marks';
import { crustGeometry, crustShader } from './crusts';
import { AROUND_M, farthestM } from './flood';
import { GroundMarksLayer } from './layer';
import { markNet } from './net';
import { raisedAt } from './raised';

const LOOK = FxGroundSchema.parse({
  enemy: { fill: '#ff0000', edge: '#ffff00' },
  player: { fill: '#0000ff', edge: '#ffffff' },
  patch: { fill: '#ff8800', edge: '#ffcc00', crust: '#000000' },
  safe: { fill: '#00ffaa', edge: '#ffffff' },
  apart_deg: 25,
  open: 0.2,
  filled: 0.5,
  edge: 1,
  edge_m: 0.1,
  stripe_m: 1,
  stripe_mps: 0.3,
  unarmed: 0.4,
  pulse_s: 2,
  fade_s: 0.1,
  after_s: 0.7,
  broken_s: 0.35,
  danger_s: 0.5,
  danger_m: 0.5,
  safe_m: 1,
  night: 0.5,
  net_m: 0.7,
  lift_m: 0.05,
});
const SHAPES: GroundMarkShape[] = [
  { kind: 'circle', r: 5 },
  { kind: 'cone', r: 6, deg: 90 },
  { kind: 'line', len: 14, w: 3 },
  { kind: 'ring', inner: 5, r: 12 },
];
/** A slope with a wave. */
const hill = (x: number, z: number) => x * 0.2 + Math.sin(z / 3);

describe('the net of a mark', () => {
  it.each(SHAPES)('covers the judged shape and lies on the ground: %o', (shape) => {
    const mark = { shape, x: 100, z: 50, heading: 0.7 };
    const { geometry, y } = markNet(mark, hill, 0.7);
    expect(y).toBe(hill(100, 50));
    const positions = geometry.getAttribute('position');
    const points = Array.from({ length: positions.count }, (_, i) => ({
      x: 100 + positions.getX(i),
      y: y + positions.getY(i),
      z: 50 + positions.getZ(i),
    }));
    for (const { x, y: height, z } of points) expect(height).toBeCloseTo(hill(x, z), 4);
    // Every place the server may hit lies in one of its triangles, and none stands far outside.
    const index = [...geometry.getIndex()!.array];
    const triangles = Array.from({ length: index.length / 3 }, (_, i) =>
      index.slice(i * 3, i * 3 + 3).map((corner) => points[corner]!),
    );
    const holds = (x: number, z: number) =>
      triangles.some((corners) => {
        const sides = corners.map((a, i) => {
          const b = corners[(i + 1) % 3]!;
          return (b.x - a.x) * (z - a.z) - (b.z - a.z) * (x - a.x);
        });
        return sides.every((side) => side >= -1e-6) || sides.every((side) => side <= 1e-6);
      });
    let inside = 0;
    for (let x = 85.13; x < 115; x += 1.31) {
      for (let z = 35.07; z < 65; z += 1.27) {
        if (!insideMark(mark, x, z, 0)) continue;
        inside += 1;
        expect(holds(x, z), `${x} ${z}`).toBe(true);
      }
    }
    expect(inside).toBeGreaterThan(8);
    const reach = Math.max(...points.map(({ x, z }) => Math.hypot(x - 100, z - 50)));
    expect(reach).toBeLessThan((shape.kind === 'line' ? Math.hypot(14, 1.5) : shape.r) * 1.05);
  });
});

function setup(ownColor = '#00ff00', dead = () => false) {
  const scene = new Scene();
  const marks = new GroundMarks();
  const classColor = (source: number) => (source === 7 ? ownColor : undefined);
  const layer = new GroundMarksLayer({ scene }, LOOK, marks, { classColor, dead });
  const put = (over: Partial<GroundMarkMessage>, nowMs = 1000) =>
    marks.put(
      {
        id: 1,
        source: 30,
        skillId: 'skill.a',
        side: 'mob',
        shape: SHAPES[0]!,
        x: 100,
        z: 50,
        heading: 0,
        remainingMs: 2000,
        totalMs: 2000,
        ...over,
      },
      nowMs,
      { roundTripMs: 0, selfId: 7 },
    );
  const frame = (nowMs: number, self: { x: number; z: number } | null = null) =>
    layer.update({ nowMs, heightAt: hill, self });
  const seen = () => {
    const found: Record<string, { shown: number; filled: number; fill: string; burns: number }> =
      {};
    scene.traverse((node) => {
      if (!node.name.startsWith('ground-mark:')) return;
      const { uniforms } = (node as Mesh).material as ShaderMaterial;
      const { uShown, uFilled, uFill, uBurns } = uniforms as Record<string, { value: number }>;
      const color = uFill!.value as unknown as { getHexString(): string };
      found[node.name.slice(12)] = {
        shown: uShown!.value,
        filled: uFilled!.value,
        fill: color.getHexString(),
        burns: uBurns!.value,
      };
    });
    return found;
  };
  return { scene, marks, layer, put, frame, seen };
}

describe('the layer of the marks', () => {
  it('draws what lies there, fills it in time and takes it away', () => {
    const { marks, put, frame, seen, layer, scene } = setup();
    frame(900);
    expect(seen()).toEqual({});
    put({});
    frame(1000);
    frame(2000);
    expect(seen()).toEqual({ 1: { shown: 1, filled: 0.5, fill: 'ff0000', burns: 0 } });
    frame(3100);
    expect(seen()['1']).toMatchObject({ shown: 1, filled: 1 });
    marks.end({ id: 1, result: 'landed' });
    frame(3150);
    expect(seen()).toEqual({});
    put({}, 4000);
    frame(4000);
    layer.leave();
    expect(seen()).toEqual({});
    layer.dispose();
    expect(scene.children).toEqual([]);
  });

  it('a patch burns, an own trap has the colour of the class and is dim until it is armed', () => {
    const { put, frame, seen } = setup();
    put({ hazard: 'ember' });
    put({ id: 2, side: 'player', source: 7, armedInMs: 1000 });
    put({ id: 3, side: 'player', source: 8, armedInMs: 0 });
    frame(1000);
    frame(1500);
    expect(seen()).toMatchObject({
      1: { burns: 1, fill: 'ff8800', filled: 0 },
      2: { burns: 0, fill: '00ff00', shown: 0.4, filled: 0 },
      3: { fill: '0000ff' },
    });
    frame(2000);
    expect(seen()['2']!.shown).toBe(1);
  });

  it('the same mark told again is drawn anew at its place, not twice', () => {
    const { put, frame, seen } = setup();
    put({});
    frame(1000);
    put({ remainingMs: 1000 }, 1500);
    frame(1700);
    expect(Object.keys(seen())).toEqual(['1']);
  });

  /** The mesh of one that is over: `uPast` and `uShown`. */
  const pastOf = (scene: Scene) => {
    const found: { past: number; shown: number }[] = [];
    scene.traverse((node) => {
      if (node.name !== 'ground-mark-past') return;
      const { uniforms } = (node as Mesh).material as ShaderMaterial;
      found.push({
        past: uniforms.uPast!.value as number,
        shown: uniforms.uShown!.value as number,
      });
    });
    return found;
  };

  it.each([
    ['landed', 700, 1],
    ['cancelled', 350, -1],
    ['over', 350, 0],
  ] as const)('one that is %s glows for a moment and is gone', (result, lastsMs, sign) => {
    const { marks, put, frame, seen, scene } = setup();
    put({});
    frame(1000);
    frame(1500);
    marks.end({ id: 1, result });
    frame(1600);
    expect(seen()).toEqual({});
    frame(1600 + lastsMs / 2);
    const [{ past, shown }] = pastOf(scene) as [{ past: number; shown: number }];
    expect(past).toBeCloseTo(sign / 2);
    expect(shown).toBeCloseTo(sign === 0 ? 0.5 : 1);
    frame(1600 + lastsMs);
    expect(pastOf(scene)).toEqual([]);
  });

  it('nothing glows of one that nobody saw, and nothing stays when the room is left', () => {
    const { marks, put, frame, layer, scene } = setup();
    put({});
    marks.end({ id: 1, result: 'landed' });
    frame(1000);
    expect(pastOf(scene)).toEqual([]);
    put({}, 1000);
    frame(1100);
    marks.end({ id: 1, result: 'landed' });
    frame(1200);
    expect(pastOf(scene)).toHaveLength(1);
    layer.leave();
    expect(pastOf(scene)).toEqual([]);
  });

  it('one that struck while the tab was hidden does not flare up when the player comes back', () => {
    const { marks, put, frame, scene } = setup();
    put({ remainingMs: 2000 });
    frame(1000);
    frame(1100);
    marks.end({ id: 1, result: 'landed' });
    frame(31_000);
    expect(pastOf(scene)).toEqual([]);
    expect(scene.getObjectByName('ground-mark:1')).toBeUndefined();
  });

  /** A number of the only mark. */
  const uniform = (scene: Scene, name: string) => {
    let value: unknown = null;
    scene.traverse((node) => {
      if (node.name.startsWith('ground-mark:'))
        value = ((node as Mesh).material as ShaderMaterial).uniforms[name]!.value;
    });
    return value as number;
  };

  it('the edge beats while the own character stands inside, and only then', () => {
    const { put, frame, scene } = setup();
    put({});
    frame(1000, { x: 100, z: 50 });
    frame(1200, { x: 100, z: 50 });
    expect(uniform(scene, 'uDanger')).toBeGreaterThan(0.4);
    frame(1400, { x: 106, z: 50 });
    expect(uniform(scene, 'uDanger')).toBe(0);
    // Burning ground has signs of its own.
    put({ hazard: 'ember' }, 1500);
    frame(1500, { x: 100, z: 50 });
    frame(1800, { x: 100, z: 50 });
    expect(uniform(scene, 'uDanger')).toBe(0);
  });

  it('nothing calls the dead out of a mark', () => {
    const { put, frame, scene } = setup('#00ff00', () => true);
    put({});
    frame(1000, { x: 100, z: 50 });
    frame(1200, { x: 100, z: 50 });
    expect(uniform(scene, 'uDanger')).toBe(0);
  });

  it('a trap is written until it is armed; the safe place of a ring is in its net', () => {
    const { put, frame, scene } = setup();
    put({ side: 'player', source: 7, armedInMs: 1000 });
    frame(1500);
    expect(uniform(scene, 'uTrap')).toBeCloseTo(0.5);
    frame(2100);
    expect(uniform(scene, 'uTrap')).toBe(2);
    put({ shape: SHAPES[3]! }, 2200);
    frame(2200);
    expect(uniform(scene, 'uSafeM')).toBe(1);
    const at = { shape: SHAPES[3]!, x: 0, z: 0, heading: 0 };
    const nearest = (insideM: number) => {
      const places = markNet(at, () => 0, 0.7, insideM).geometry.getAttribute('at');
      return Math.min(
        ...Array.from({ length: places.count }, (_, i) =>
          Math.hypot(places.getX(i), places.getY(i)),
        ),
      );
    };
    expect(nearest(0)).toBeGreaterThan(4.8);
    expect(nearest(1)).toBeLessThan(4);
  });

  it('a class with the colour of the enemies does not lay marks that look like theirs', () => {
    const { put, frame, seen } = setup('#c03000');
    put({ side: 'player', source: 7, armedInMs: 0 });
    frame(1000);
    expect(seen()['1']!.fill).toBe('0000ff');
  });

  it('R2.4: the last breath of a private fight ends at the edge of its arena, and a column stands in the safe place', () => {
    const scene = new Scene();
    const marks = new GroundMarks();
    const arena = { x: 100, z: 50, radius: 17 };
    const look = { ...LOOK, safe_column: { height_m: 9, strength: 0.9 } };
    const layer = new GroundMarksLayer({ scene }, look, marks, {
      classColor: () => undefined,
      arenaOf: (source) => (source === 30 ? arena : null),
    });
    const ring = { kind: 'ring', inner: 4, r: 36 } as const;
    const lay = (id: number, source: number) =>
      marks.put(
        {
          ...{ id, source, skillId: 'skill.a', side: 'mob' as const, shape: ring, x: 104, z: 52 },
          ...{ heading: 0, remainingMs: 3000, totalMs: 3000 },
        },
        0,
        { roundTripMs: 0, selfId: 7 },
      );
    lay(1, 30);
    lay(2, 31);
    layer.update({ nowMs: 500, heightAt: hill, self: null });
    const uniform = (id: number, name: string) => {
      const mesh = scene.getObjectByName(`ground-mark:${id}`) as Mesh;
      return ((mesh.material as ShaderMaterial).uniforms[name] as { value: Vector3 }).value;
    };
    // In the frame of the mark: its middle lies 4 and 2 m from the one of the arena.
    const { x, y, z } = uniform(1, 'uArena');
    expect([Math.hypot(x, y), z]).toEqual([Math.hypot(4, 2), 17]);
    // Somebody else's ring keeps its whole reach.
    expect(uniform(2, 'uArena').z).toBe(0);
    const columns = () => {
      let count = 0;
      scene.traverseVisible((node) => void (count += node.name === 'ground-mark-safe' ? 1 : 0));
      return count;
    };
    expect(columns()).toBe(1);
    // An angle handed from corner to corner leaves a seam where it jumps: a bundle of lines from top to bottom.
    const column = scene.getObjectByName('ground-mark-safe') as Mesh;
    expect((column.material as ShaderMaterial).vertexShader).not.toContain('atan');
    marks.clear();
    layer.update({ nowMs: 600, heightAt: hill, self: null });
    expect(columns()).toBe(0);
    layer.dispose();
  });

  it('R2.4: a mark that is told before the fight it belongs to (a lost connection) still gets its arena and its column', () => {
    const scene = new Scene();
    const marks = new GroundMarks();
    let arena: { x: number; z: number; radius: number } | null = null;
    const look = { ...LOOK, safe_column: { height_m: 9, strength: 0.9 } };
    const layer = new GroundMarksLayer({ scene }, look, marks, {
      classColor: () => undefined,
      arenaOf: () => arena,
    });
    const shape = { kind: 'ring', inner: 4, r: 36 } as const;
    marks.put(
      {
        ...{ id: 1, source: 30, skillId: 'skill.a', side: 'mob' as const, shape, x: 104, z: 52 },
        ...{ heading: 0, remainingMs: 2000, totalMs: 3000 },
      },
      0,
      { roundTripMs: 0, selfId: 7 },
    );
    const columns = () => {
      let count = 0;
      scene.traverse((node) => void (count += node.name === 'ground-mark-safe' ? 1 : 0));
      return count;
    };
    layer.update({ nowMs: 10, heightAt: hill, self: null });
    expect(columns()).toBe(0);
    arena = { x: 100, z: 50, radius: 17 };
    layer.update({ nowMs: 26, heightAt: hill, self: null });
    expect(columns()).toBe(1);
    const drawn = scene.getObjectByName('ground-mark:1');
    layer.update({ nowMs: 42, heightAt: hill, self: null });
    expect(scene.getObjectByName('ground-mark:1')).toBe(drawn);
    // His fight is over a moment before his mark is: it keeps what it had.
    arena = null;
    layer.update({ nowMs: 58, heightAt: hill, self: null });
    expect(scene.getObjectByName('ground-mark:1')).toBe(drawn);
    layer.dispose();
  });
});

describe('R3: a light for its own people', () => {
  it('has the colours of a lamp, whoever lit it, and lies under every attack', () => {
    const scene = new Scene();
    const marks = new GroundMarks();
    const lamp = { fill: '#fff0cf', edge: '#fffdf2' };
    const layer = new GroundMarksLayer({ scene }, LOOK, marks, {
      classColor: () => '#00ff00',
      lightOf: (skillId) => (skillId === 'skill.light' ? lamp : null),
    });
    const put = (id: number, over: Partial<GroundMarkMessage>) =>
      marks.put(
        {
          ...{ id, source: 7, skillId: 'skill.light', side: 'player', x: 0, z: 0, heading: 0 },
          ...{ shape: SHAPES[0]!, remainingMs: 12_000, totalMs: 12_000 },
          ...over,
        },
        1000,
        { roundTripMs: 0, selfId: 7 },
      );
    put(1, { pulses: { left: 6, everyMs: 2000, nextInMs: 0 } });
    put(2, { side: 'mob', skillId: 'skill.a' });
    put(3, { skillId: 'skill.trap', armedInMs: 0 });
    // A creature never lights one for the players.
    put(4, { side: 'mob' });
    layer.update({ nowMs: 2000, heightAt: hill, self: { x: 0, z: 0 } });
    const read = (id: number) => {
      const mesh = scene.getObjectByName(`ground-mark:${id}`) as Mesh;
      const { uniforms } = mesh.material as ShaderMaterial;
      const fill = (uniforms.uFill!.value as { getHexString(): string }).getHexString();
      const { uDanger, uFilled, uIsLight } = uniforms as Record<string, { value: number }>;
      return {
        ...{ fill, light: uIsLight!.value, danger: uDanger!.value, filled: uFilled!.value },
        order: mesh.renderOrder,
      };
    };
    const light = read(1);
    expect(light).toMatchObject({ fill: 'fff0cf', light: 1, danger: 0, filled: 0.5 });
    expect(read(2)).toMatchObject({ fill: 'ff0000', light: 0 });
    expect(read(3)).toMatchObject({ fill: '00ff00', light: 0 });
    expect(read(4)).toMatchObject({ fill: 'ff0000', light: 0 });
    expect(light.order).toBeLessThan(read(2).order);
    layer.dispose();
  });
});

describe('V1: crusts and floods', () => {
  const FLOOD = { kind: 'flood', r: 30 } as const;
  const CRUST: Partial<GroundMarkMessage> = {
    ...{ id: 5, shape: { kind: 'circle' as const, r: 3 }, crust: {} },
    ...{ remainingMs: 45_000, totalMs: 45_000 },
  };
  /** Names of all meshes that would be drawn. */
  const names = (scene: Scene): string[] => {
    const found: string[] = [];
    scene.traverseVisible((node) => void ((node as Mesh).isMesh && found.push(node.name)));
    return found;
  };
  const uniformsOf = (scene: Scene, name: string): Record<string, { value: unknown }> => {
    const mesh = scene.getObjectByName(name) as Mesh;
    const material = mesh.material as ShaderMaterial;
    return (material.userData.uniforms ?? material.uniforms) as Record<string, { value: unknown }>;
  };
  const number = (scene: Scene, name: string, uniform: string) =>
    uniformsOf(scene, name)[uniform]!.value as number;

  it('a crust is a body of its own, never a lit mark, and nothing of it lies outside of the judged place', () => {
    const { scene, put, frame, seen } = setup();
    put(CRUST);
    frame(1000);
    frame(2500);
    expect(seen()).toEqual({});
    expect(names(scene)).toEqual(['ground-crust:5']);
    const { geometry, y } = crustGeometry({ x: 100, z: 50 }, 3, hill, 4);
    const at = geometry.getAttribute('position');
    let least = Infinity;
    for (let i = 0; i < at.count; i += 1) {
      const [x, z] = [at.getX(i), at.getZ(i)];
      const m = Math.hypot(x, z);
      expect(m).toBeLessThanOrEqual(3.0001);
      if (i >= at.count - 73) least = Math.min(least, m);
      // It stands up from the ground, all of it but its foot.
      const up = y + at.getY(i) - hill(100 + x, 50 + z);
      expect(up).toBeLessThan(0.38);
      if (i < at.count - 73) expect(up).toBeGreaterThan(0.09);
    }
    expect(least).toBeGreaterThan(2.9);
  });

  it('comes up out of the ground, cracks in three steps under whoever it carries, and goes', () => {
    const { scene, marks, put, frame } = setup();
    const name = 'ground-crust:5';
    put(CRUST);
    frame(1000);
    const mesh = scene.getObjectByName(name)!;
    const low = mesh.position.y;
    frame(1600);
    const high = mesh.position.y;
    expect(high).toBeGreaterThan(low);
    expect(number(scene, name, 'uCracks')).toBe(0);
    const whole = number(scene, name, 'uRim');
    expect(whole).toBeGreaterThanOrEqual(1);
    const melts = { ...CRUST, remainingMs: 3000, totalMs: 3000, crust: { carriesMs: 3000 } };
    put(melts, 2500);
    const steps = [2600, 2900, 3400, 3700, 3900, 4400, 4700, 5000].map((at) => {
      frame(at);
      return number(scene, name, 'uCracks');
    });
    // Told again it is the same one: it does not come up a second time.
    expect(scene.getObjectByName(name)).toBe(mesh);
    expect([steps[1], steps[4], steps[7]]).toEqual([1, 2, 3]);
    expect(mesh.position.y).toBeLessThan(high);
    expect(number(scene, name, 'uRim')).toBeLessThan(whole);
    marks.end({ id: 5, result: 'over' });
    frame(5100);
    expect(names(scene)).toEqual(['ground-crust-past']);
    expect(number(scene, 'ground-crust-past', 'uGone')).toBeGreaterThan(0);
    frame(5700);
    expect(names(scene)).toEqual([]);
  });

  it('whoever stands on one stands on the slab, and steps up over its edge; without crusts nobody is raised', () => {
    const { scene, marks, put, frame, layer } = setup();
    frame(900);
    expect(raisedAt(scene, 100, 50)).toBe(0);
    put(CRUST);
    frame(1000);
    frame(2000);
    const up = [0, 2, 2.8, 3.1].map((m) => raisedAt(scene, 100 + m, 50));
    expect(up[0]).toBeGreaterThan(0.16);
    expect(up[1]).toBeCloseTo(up[0]!);
    expect(up[2]).toBeCloseTo(up[0]! / 2);
    expect(up[3]).toBe(0);
    marks.end({ id: 5, result: 'cancelled' });
    frame(2100);
    expect(raisedAt(scene, 100, 50)).toBe(0);
    put(CRUST, 3000);
    frame(3100);
    layer.leave();
    expect(raisedAt(scene, 100, 50)).toBe(0);
  });

  it('a clod falls without its rim, and has it as soon as it lies there', () => {
    const { scene, put, frame } = setup();
    const name = 'ground-crust:5';
    put({ ...CRUST, crust: { clod: true } });
    frame(1000);
    frame(1200);
    const mesh = scene.getObjectByName(name)!;
    expect(mesh.position.y).toBeGreaterThan(hill(100, 50) + 3);
    expect(mesh.scale.x).toBeLessThan(1);
    expect(number(scene, name, 'uRim')).toBe(0);
    frame(1700);
    expect(mesh.position.y).toBeCloseTo(hill(100, 50));
    expect(mesh.scale.x).toBe(1);
    expect(number(scene, name, 'uRim')).toBeGreaterThan(1);
  });

  it('the shore creeps in from the farthest place and reaches the crusts when the flood strikes', () => {
    const { scene, marks, put, frame } = setup();
    put(CRUST);
    put({ id: 6, shape: FLOOD, remainingMs: 3400, totalMs: 3400 });
    frame(1000);
    const from = farthestM({ x: 100, z: 50, radius: 30 }, [{ x: 100, z: 50, r: 3 }]);
    expect(from).toBeCloseTo(27);
    const shore = () => number(scene, 'ground-flood:6', 'uShore');
    expect(shore()).toBeCloseTo(from, 0);
    frame(2700);
    expect(shore()).toBeCloseTo(from / 2, 0);
    frame(4400);
    expect(shore()).toBeLessThanOrEqual(0);
    marks.end({ id: 6, result: 'landed' });
    put({ id: 7, shape: FLOOD, hazard: 'ember', remainingMs: 4000, totalMs: 4000 }, 4400);
    frame(4450, { x: 104, z: 50 });
    expect(names(scene).sort()).toEqual(['ground-crust:5', 'ground-flood:7']);
    expect(number(scene, 'ground-flood:7', 'uBurns')).toBe(1);
    // Only round the figure.
    expect(number(scene, 'ground-flood:7', 'uAround')).toBe(AROUND_M);
    expect(uniformsOf(scene, 'ground-flood:7').uSelf!.value).toMatchObject({ x: 4, y: 0 });
    frame(8390);
    marks.end({ id: 7, result: 'over' });
    frame(8450);
    expect(names(scene)).toContain('ground-flood-past');
    frame(9300);
    expect(names(scene)).toEqual(['ground-crust:5']);
  });

  it('knows its crusts by the places they are drawn at, without one it closes on the middle', () => {
    const { scene, put, frame, layer } = setup();
    put({ id: 6, shape: FLOOD });
    frame(1000);
    const crusts = () => uniformsOf(scene, 'ground-flood:6').uCrusts!.value as Vector3[];
    expect(crusts().every(({ z }) => z === 0)).toBe(true);
    expect(farthestM({ x: 0, z: 0, radius: 13 }, [])).toBe(13);
    put({ ...CRUST, x: 104, z: 48 });
    frame(1100);
    expect(crusts()[0]).toMatchObject({ x: 4, y: -2, z: 3 });
    layer.leave();
    expect(names(scene)).toEqual([]);
    layer.dispose();
    expect(scene.children).toEqual([]);
  });

  it('its shader fits into the one of three', () => {
    const { vertexShader, fragmentShader } = ShaderLib.lambert;
    const made = crustShader({ vertexShader, fragmentShader });
    expect(made.fragmentShader).toContain('uRimColor');
    expect(() => crustShader({ vertexShader, fragmentShader: '' })).toThrow('crust');
  });
});
