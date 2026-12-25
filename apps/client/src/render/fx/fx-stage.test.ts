import { Mesh, Scene, type ShaderMaterial } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { qualityProfile } from '../../settings/quality';
import { FLASH_LIGHTS } from '../atmosphere/night-lights';
import { looksFixture, person } from './fx-fixture';
import { FxStage, type BodyOf } from './fx-stage';
import { flightSeconds, Looks } from './looks';

const looks = new Looks(looksFixture());
const nobody: BodyOf = () => null;

function stageOf(quality: 'low' | 'medium' = 'medium', calm = false) {
  const scene = new Scene();
  const stage = new FxStage(scene, looks, () => 0, calm);
  stage.setQuality(qualityProfile(quality));
  const drawn = () => {
    let calls = 0;
    scene.traverse((object) => {
      if (object instanceof Mesh && object.visible) calls += 1;
    });
    return calls;
  };
  return { scene, stage, drawn };
}

afterEach(() => {
  for (const lamp of FLASH_LIGHTS) lamp.intensity = 0;
});

describe('FxStage', () => {
  it('draws everything in three calls and nothing when it is over', () => {
    const { stage, drawn } = stageOf();
    expect(drawn()).toBe(0);
    for (let i = 0; i < 10; i += 1) stage.play(looks.get('all'), person(i), 1000);
    stage.update(1000, nobody);
    expect(drawn()).toBe(3);
    stage.update(2000, nobody);
    expect(drawn()).toBe(0);
    expect(stage.busy).toBe(false);
  });

  it('a thousand effects leave nothing behind and never take more than the pools hold', () => {
    const { scene, stage } = stageOf();
    let objects = 0;
    scene.traverse(() => (objects += 1));
    let nowMs = 0;
    for (let i = 0; i < 1000; i += 1) {
      nowMs += 16;
      stage.play(looks.get('all'), person(i % 7), nowMs, { entityId: i % 30 });
      stage.begin(`cast:${i % 40}`, looks.get('lasts'), person(), nowMs);
      if (i % 3 === 0) stage.end(`cast:${i % 40}`, nowMs);
      stage.update(nowMs, nobody);
      const { marks, motes, ribbons, lasting } = stage.counts;
      expect(marks).toBeLessThanOrEqual(16);
      expect(motes).toBeLessThanOrEqual(128);
      expect(ribbons).toBeLessThanOrEqual(16);
      expect(lasting).toBeLessThanOrEqual(32);
    }
    for (let i = 0; i < 40; i += 1) stage.end(`cast:${i}`, nowMs);
    stage.update(nowMs + 5000, nobody);
    expect(stage.counts).toEqual({ marks: 0, motes: 0, ribbons: 0, lasting: 0 });
    let after = 0;
    scene.traverse(() => (after += 1));
    expect(after).toBe(objects);
  });

  it('plays while the page is hidden without growing, and is over when it is seen again', () => {
    const { stage } = stageOf();
    // Messages come, no frame is drawn.
    for (let i = 0; i < 500; i += 1) stage.play(looks.get('all'), person(), i * 100);
    stage.update(60_000, nobody);
    stage.update(60_016, nobody);
    expect(stage.busy).toBe(false);
  });

  it('what lasts follows its body, repeats its motes and goes out when it ends', () => {
    const { stage } = stageOf();
    let x = 0;
    const walker: BodyOf = (id) => (id === 7 ? person(x) : null);
    stage.begin('cast', looks.get('lasts'), person(), 0, { entityId: 7, castS: 1.5 });
    for (let ms = 0; ms <= 1000; ms += 16) {
      x = ms / 1000;
      stage.update(ms, walker);
    }
    expect(stage.counts.marks).toBe(1);
    expect(stage.counts.motes).toBeGreaterThan(0);
    // Again with the same look: nothing new begins.
    stage.begin('cast', looks.get('lasts'), person(), 1000, { entityId: 7 });
    expect(stage.counts.marks).toBe(1);
    stage.end('cast', 1000);
    stage.update(1200, walker);
    expect(stage.counts.marks).toBe(1);
    stage.update(1400, walker);
    expect(stage.busy).toBe(false);
  });

  it('two bands on one body: the end of the first does not leave the second behind', () => {
    const held = { as: 'ribbon', draw: 'pillar', hold: true, follow: true, out_s: 0.2 };
    const two = new Looks(
      looksFixture({
        looks: { ...looksFixture().looks, held: { palette: 'one', layers: [held] } },
      }),
    );
    const stage = new FxStage(new Scene(), two, () => 0);
    stage.setQuality(qualityProfile('medium'));
    let x = 0;
    const walker: BodyOf = (id) => person(id === 7 ? x : 50);
    for (const key of ['one', 'two']) {
      stage.begin(key, two.get('held'), person(), 0, { entityId: 7 });
    }
    stage.end('one', 100);
    x = 4;
    stage.update(20_000, walker);
    // Its place among the carriers is still its own when somebody else comes.
    stage.begin('other', two.get('held'), person(50), 20_000, { entityId: 8 });
    stage.update(20_016, walker);
    const { carriers, uniforms } = stage as unknown as {
      carriers: { entityId: number }[];
      uniforms: { uCarried: { value: { x: number }[] } };
    };
    const place = carriers.findIndex(({ entityId }) => entityId === 7);
    expect(uniforms.uCarried.value[place]?.x).toBe(4);
    stage.end('two', 20_100);
    stage.end('other', 20_100);
    stage.update(40_000, walker);
    expect(stage.busy).toBe(false);
  });

  it('low draws the simple version, without lamps', () => {
    const { stage } = stageOf('low');
    stage.play(looks.get('rich'), person(), 0);
    expect(stage.counts).toMatchObject({ marks: 1, motes: 0 });
    stage.play(looks.get('all'), person(), 0);
    expect(stage.counts.motes).toBe(2);
    stage.update(50, nobody);
    expect(FLASH_LIGHTS.map(({ intensity }) => intensity)).toEqual([0, 0]);
  });

  it('who wants less motion sees no waves and no flashes of light', () => {
    const { stage } = stageOf('medium', true);
    stage.play(looks.get('rich'), person(), 0);
    expect(stage.counts.marks).toBe(0);
    stage.play(looks.get('all'), person(), 0);
    stage.update(50, nobody);
    expect(FLASH_LIGHTS.map(({ intensity }) => intensity)).toEqual([0, 0]);
  });

  it('borrows two lamps at most and gives them back', () => {
    const { stage } = stageOf();
    for (let i = 0; i < 5; i += 1) stage.play(looks.get('all'), person(i), 0);
    stage.update(60, nobody);
    const shining = FLASH_LIGHTS.filter(({ intensity }) => intensity > 0);
    expect(shining.length).toBeGreaterThan(0);
    expect(shining.length).toBeLessThanOrEqual(2);
    stage.update(1000, nobody);
    expect(FLASH_LIGHTS.map(({ intensity }) => intensity)).toEqual([0, 0]);
  });

  it('a flying look says when it is there, never later than the longest flight', () => {
    const { flight } = looks.visuals;
    expect(flightSeconds(4, flight)).toBeCloseTo(0.1);
    expect(flightSeconds(400, flight)).toBe(0.25);
    const { stage } = stageOf();
    expect(stage.fly(looks.get('fly'), person(0), person(8), 0)).toBeCloseTo(0.2);
    expect(stage.counts.ribbons).toBe(1);
    expect(stage.fly(null, person(0), person(8), 0)).toBe(0);
  });

  it('what runs down a line is born where it has got to', () => {
    const layer = { as: 'motes', draw: 'smoke', count: 10, size_m: [1, 1], life_s: [0.2, 0.2] };
    const line = { ...layer, way: 'along', spread_m: [0, 10], aside_m: 1 };
    const at_once = { palette: 'one', layers: [line] };
    const runs = { palette: 'one', layers: [{ ...line, along_mps: 10 }] };
    const lines = new Looks(looksFixture({ looks: { ...looksFixture().looks, at_once, runs } }));
    const { stage } = stageOf();
    stage.play(lines.get('at_once'), person(), 0);
    stage.update(150, nobody);
    expect(stage.counts.motes).toBe(10);
    stage.update(250, nobody);
    expect(stage.counts.motes).toBe(0);
    stage.play(lines.get('runs'), person(), 1000);
    stage.update(1700, nobody);
    const { motes } = stage.counts;
    expect(motes).toBeGreaterThan(2);
    expect(motes).toBeLessThan(9);
    stage.update(2250, nobody);
    expect(stage.counts.motes).toBe(0);
  });

  it('gives everything back at the end', () => {
    const { scene, stage } = stageOf();
    const gone = vi.fn();
    scene.traverse((object) => {
      if (!(object instanceof Mesh)) return;
      const { geometry, material } = object as Mesh<Mesh['geometry'], ShaderMaterial>;
      geometry.addEventListener('dispose', gone);
      material.addEventListener('dispose', gone);
    });
    stage.play(looks.get('all'), person(), 0);
    stage.dispose();
    expect(gone).toHaveBeenCalledTimes(6);
    expect(scene.children).toHaveLength(0);
  });
});
