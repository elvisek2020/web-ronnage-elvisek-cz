import { Group, Mesh, Scene } from 'three';
import { beforeEach, describe, expect, it } from 'vitest';
import { ExpectedBodies } from './expected-bodies';
import type { MobBody } from './figures/mob-body';
import { setWorldCover } from './world-cover';

let scene: Scene;
let made: { id: string; root: Group; bodyShown: boolean; disposed: boolean; updates: number }[];
let prepared: (() => void)[];
let expected: ExpectedBodies;
const hangers = () => scene.children.map(({ name, visible }) => [name, visible]);

beforeEach(() => {
  scene = new Scene();
  made = [];
  prepared = [];
  expected = new ExpectedBodies(scene, {
    make: (id) => {
      if (id === 'mob.wolf') return null;
      const root = new Group();
      root.add(new Mesh());
      const one = { id, root, bodyShown: false, disposed: false, updates: 0 };
      made.push(one);
      return Object.assign(one, {
        update: () => void (one.updates += 1),
        dispose: () => void (one.disposed = true),
      }) as unknown as MobBody;
    },
    prepare: () => new Promise<void>((resolve) => prepared.push(resolve)),
  });
});
const frame = async () => {
  await Promise.resolve();
  expected.update();
};

describe('ExpectedBodies', () => {
  it('loads out of sight, gets ready, is on two pictures and leaves the scene', async () => {
    expected.expect('fight', ['mob.guardian']);
    await frame();
    expect(hangers()).toEqual([['expected:mob.guardian', false]]);
    expect(prepared).toHaveLength(0);
    made[0]!.bodyShown = true;
    await frame();
    // Past its fade in: no ghost is compiled.
    expect(made[0]!.updates).toBe(2);
    expect(prepared).toHaveLength(1);
    await frame();
    expect(hangers()).toEqual([['expected:mob.guardian', false]]);
    prepared[0]!();
    await frame();
    const [hanger] = scene.children;
    expect(hanger!.visible).toBe(true);
    // Too small and too deep for a single pixel, but not left out by the camera.
    expect(hanger!.scale.x).toBeLessThan(0.01);
    expect(hanger!.position.y).toBeLessThan(-100);
    hanger!.traverse((node) => expect(node.frustumCulled).toBe(false));
    // A loading screen that still builds the scene draws nothing: that is no picture.
    setWorldCover('build');
    for (let i = 0; i < 5; i += 1) await frame();
    setWorldCover('none');
    expect(expected.isReady('mob.guardian')).toBe(false);
    await frame();
    await frame();
    expect(expected.isReady('mob.guardian')).toBe(true);
    // Its materials keep the shaders, the scene has nothing to do with it any more.
    expect(scene.children).toEqual([]);
    expect(made[0]!.disposed).toBe(false);
  });

  it('is made once, whoever asks, and thrown away when nobody expects it any more', () => {
    expected.expect('fight', ['mob.guardian', 'mob.wolf']);
    expected.expect('event', ['mob.guardian']);
    expect(made).toHaveLength(1);
    expected.expect('fight', []);
    expect(made[0]!.disposed).toBe(false);
    expected.expect('event', []);
    expect(made[0]!.disposed).toBe(true);
    expect(scene.children).toEqual([]);
  });

  it('a new quality makes everybody anew', () => {
    expected.expect('fight', ['mob.guardian']);
    expected.again();
    expect(made.map(({ disposed }) => disposed)).toEqual([true, false]);
    expected.clear();
    expect(made.map(({ disposed }) => disposed)).toEqual([true, true]);
  });
});
