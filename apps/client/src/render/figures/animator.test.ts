import { AnimationClip, Group, NumberKeyframeTrack, Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { Animator, REDUCED_ANIMATION_HZ, reducedStep, seekTime, withFallbacks } from './animator';

const RULES = { runSpeedMps: 3, idleSpeedMps: 0.2, crossfadeS: 0.1, attackMaxSpeedup: 2 };

/** A root with one node whose `position.x` each clip drives to a distinct value. */
function rig() {
  const root = new Group();
  const node = new Object3D();
  node.name = 'node';
  root.add(node);
  const clip = (name: string, value: number, duration = 1) =>
    new AnimationClip(name, duration, [
      new NumberKeyframeTrack('node.position[x]', [0, duration], [value, value]),
    ]);
  return { root, node, clip };
}

describe('withFallbacks', () => {
  it('lets run and walk stand in for each other', () => {
    const walk = new AnimationClip('w', 1, []);
    expect(withFallbacks({ walk }).run).toBe(walk);
    expect(withFallbacks({ run: walk }).walk).toBe(walk);
    expect(withFallbacks({}).run).toBeUndefined();
  });
});

describe('reducedStep', () => {
  it('advances every frame at full rate and at 10 Hz otherwise', () => {
    expect(reducedStep(0, 0.016, true)).toEqual([0.016, 0]);
    expect(reducedStep(0, 0, true)).toEqual([0, 0]);
    const [none, rest] = reducedStep(0.05, 0.016, false);
    expect(none).toBeNull();
    expect(rest).toBeCloseTo(0.066);
    const [step, left] = reducedStep(0.09, 0.016, false);
    expect(step).toBeCloseTo(0.106);
    expect(left).toBe(0);
    expect(1 / REDUCED_ANIMATION_HZ).toBeCloseTo(0.1);
    expect(reducedStep(0, Number.NaN, false)).toEqual([null, 0]);
  });
});

describe('seekTime', () => {
  it('clamps into the clip and maps Infinity and NaN to the last frame', () => {
    expect(seekTime(0.4, 1.5)).toBeCloseTo(0.4);
    expect(seekTime(-1, 1.5)).toBe(0);
    expect(seekTime(Number.POSITIVE_INFINITY, 1.5)).toBe(1.5);
    expect(seekTime(Number.NaN, 1.5)).toBe(1.5);
  });
});

describe('Animator', () => {
  it('plays idle at once and the walk clip when the figure moves', () => {
    const { root, node, clip } = rig();
    const animator = new Animator(root, { idle: clip('idle', 1), walk: clip('walk', 2) }, RULES);
    animator.update(0, 0, 0, false, true);
    expect(node.position.x).toBeCloseTo(1);
    for (let i = 1; i <= 60; i += 1) animator.update(0.016, i * 16, 1.5, false, true);
    expect(node.position.x).toBeCloseTo(2);
    // run falls back to walk.
    for (let i = 61; i <= 120; i += 1) animator.update(0.016, i * 16, 5, false, true);
    expect(animator.machine.clip).toBe('run');
    expect(node.position.x).toBeCloseTo(2);
    animator.dispose();
  });

  it('plays the attack once and returns to idle', () => {
    const { root, node, clip } = rig();
    const animator = new Animator(
      root,
      { idle: clip('idle', 1), attack: clip('attack', 5, 0.5) },
      RULES,
    );
    animator.update(0, 0, 0, false, true);
    animator.attack(10);
    animator.update(0.016, 10, 0, false, true);
    for (let i = 1; i <= 10; i += 1) animator.update(0.016, 10 + i * 16, 0, false, true);
    expect(node.position.x).toBeCloseTo(5);
    for (let i = 11; i <= 60; i += 1) animator.update(0.016, 10 + i * 16, 0, false, true);
    expect(animator.machine.clip).toBe('idle');
    expect(node.position.x).toBeCloseTo(1);
  });

  it('advances reduced-rate figures only every 0.1 s', () => {
    const { root, clip } = rig();
    const animator = new Animator(root, { idle: clip('idle', 1) }, RULES);
    expect(animator.update(0.016, 0, 0, false, false)).toBe(true); // first output applies at once
    let advanced = 0;
    for (let i = 1; i <= 60; i += 1)
      if (animator.update(0.016, i * 16, 0, false, false)) advanced += 1;
    expect(advanced).toBeGreaterThanOrEqual(8);
    expect(advanced).toBeLessThanOrEqual(10);
  });

  it('swapped in after death shows the fallen pose at once (no second fall)', () => {
    const { root, node } = rig();
    // Death clip: standing (x = 0) at t = 0, lying (x = 10) at t = 1.
    const death = new AnimationClip('death', 1, [
      new NumberKeyframeTrack('node.position[x]', [0, 1], [0, 10]),
    ]);
    const idle = new AnimationClip('idle', 1, [
      new NumberKeyframeTrack('node.position[x]', [0, 1], [1, 1]),
    ]);
    const lying = new Animator(root, { idle, death }, RULES, {
      deadElapsedS: Number.POSITIVE_INFINITY,
    });
    lying.update(0, 0, 0, true, true);
    expect(node.position.x).toBeCloseTo(10);
    for (let i = 1; i <= 30; i += 1) lying.update(0.016, i * 16, 0, true, true);
    expect(node.position.x).toBeCloseTo(10);
    lying.dispose();

    const { root: root2, node: node2 } = rig();
    const falling = new Animator(root2, { idle, death }, RULES, { deadElapsedS: 0.5 });
    falling.update(0, 0, 0, true, true);
    expect(node2.position.x).toBeCloseTo(5);
    falling.dispose();

    // Fresh (alive) animator: death starts from the standing pose, as before.
    const { root: root3, node: node3 } = rig();
    const alive = new Animator(root3, { idle, death }, RULES);
    alive.update(0, 0, 0, false, true);
    alive.update(0, 16, 0, true, true);
    expect(node3.position.x).toBeLessThan(5);
    alive.dispose();
  });
});
