import { Scene } from 'three';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { installFakeDocument } from '../ui/admin/test-dom';
import { LampStage, type LampPlace } from './lamp-stage';
import type { NameplateRef } from './nameplate-declutter';
import { PICK_IDS } from './pick-ids';
import { DEFAULT_RENDER_QUALITY } from './render-quality';

beforeEach(() => void installFakeDocument());
afterEach(() => void vi.unstubAllGlobals());

it('has its name and takes a click only while it asks', () => {
  const scene = new Scene();
  let asks: LampPlace | null = null;
  const stage = new LampStage(
    { scene, quality: () => DEFAULT_RENDER_QUALITY },
    { label: 'lamp', asks: () => asks, atHand: () => true, calm: true },
  );
  const frame = (x: number) =>
    stage.update({
      ...{ dtS: 0.05, nowMs: 0, heightAt: () => 0, self: { x, z: 0 }, focus: { x, z: 0 } },
      keyText: () => 'F',
    });
  const plates = () => {
    const out: NameplateRef[] = [];
    stage.collectPlates(out);
    return out.length;
  };
  frame(0);
  expect([...stage.picks.candidates()]).toEqual([]);
  expect(plates()).toBe(0);
  asks = { index: 1, x: 3, z: 0 };
  frame(0);
  const id = PICK_IDS.encounter.id(1);
  expect([...stage.picks.candidates()].map((one) => one.id)).toEqual([id, id, id]);
  expect(stage.picks.nameOf!(id)).toBe('lamp');
  expect(stage.picks.nameOf!(PICK_IDS.encounter.id(0))).toBeNull();
  expect(plates()).toBe(1);
  frame(40);
  expect(plates()).toBe(0);
  stage.setPlatesHidden(true);
  frame(0);
  expect(plates()).toBe(0);
  stage.dispose();
  expect(scene.children).toEqual([]);
});
