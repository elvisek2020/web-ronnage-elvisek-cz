/** D2: where the companion is drawn, what stands over his head, and how he goes. The procedural figure: no files in a unit test. */
import type { NpcGuideEntry } from '@ronnage/content-schema';
import { Scene } from 'three';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { installFakeDocument } from '../../ui/admin/test-dom';
import type { AssetRegistry } from '../assets/asset-registry';
import { setThrow } from '../fx/pebble';
import { LABEL_NO_ROOM_CLASS } from '../nameplate-declutter';
import type { NameplateRef } from '../nameplate-declutter';
import { DEFAULT_RENDER_QUALITY } from '../render-quality';
import { CompanionLayer } from './companion-layer';

const HOME = { x: 90, z: 104 };
const PERSON: NpcGuideEntry = {
  ...{ id: 'npc.tonik', nameKey: 'npc.tonik.name', role: 'traveller', roleKey: 'npc.tonik.role' },
  ...HOME,
  ...{ heading: 0, idle: 'stand', kit: 'none', sells: false },
  look: {
    ...{ outfit: 'peasant', color: '#cdbd93', legs: null, wear: [], appearance: {} },
    ...{ weapon: null, offhand: null },
  },
};
const NO_FILES: AssetRegistry = {
  model: () => Promise.reject(new Error('none')),
  peekModel: () => null,
  texture: () => Promise.reject(new Error('none')),
  atlas: () => Promise.reject(new Error('none')),
  peekAtlas: () => null,
} as unknown as AssetRegistry;
const SELF = { x: 100, z: 104 };

let scene: Scene;
let layer: CompanionLayer;
let nowMs: number;

beforeEach(() => {
  installFakeDocument();
  scene = new Scene();
  nowMs = 1000;
  const quality = () => ({ ...DEFAULT_RENDER_QUALITY, models: false });
  layer = new CompanionLayer(
    { scene, t: (key) => key, container: null as never, quality },
    { person: PERSON, registry: NO_FILES, catalog: null },
  );
});
afterEach(() => void vi.unstubAllGlobals());

const figure = () => scene.getObjectByName('companion')!;
const pass = (seconds: number, self: typeof SELF | null = SELF) => {
  for (let left = seconds; left > 1e-6; left -= 0.05) {
    nowMs += 50;
    layer.update({
      ...{ dtS: 0.05, nowMs, heightAt: () => 2, self, focus: SELF },
      keyText: () => null,
    });
  }
};
const walkTo = (x: number, moving = false) =>
  layer.place({ x, z: 104, heading: Math.PI / 2, moving }, nowMs);
const plates = () => {
  const out: NameplateRef[] = [];
  layer.collectPlates(out);
  return out;
};
/** The label renderer puts the plate on the page. */
const onPage = () => {
  for (const { element } of plates()) Object.assign(element, { isConnected: true });
};

it('nothing of him is drawn before the server gives him a place, also while his files come', () => {
  pass(0.2);
  layer.expect();
  pass(0.2);
  expect(figure().visible).toBe(false);
  expect(plates()).toEqual([]);
  expect(layer.position()).toBeNull();
});

it('glides between the places the server says, and has no volume for a click', () => {
  walkTo(96, true);
  pass(0.1);
  walkTo(97, true);
  pass(0.1);
  walkTo(98, false);
  pass(0.1);
  expect(figure().position.x).toBeGreaterThan(96.5);
  expect(figure().position.x).toBeLessThan(98);
  pass(0.4);
  expect(figure().position).toMatchObject({ x: 98, y: 2, z: 104 });
  expect(layer).not.toHaveProperty('picks');
  expect(plates()).toHaveLength(1);
  layer.setPlatesHidden(true);
  pass(0.05);
  expect(plates()).toEqual([]);
});

it('his words can be read over his head, or nowhere', () => {
  expect(layer.say('hi', 5, nowMs)).toBe(false);
  walkTo(97);
  pass(0.2);
  onPage();
  expect(layer.say('hi', 5, nowMs)).toBe(true);
  const [plate] = plates();
  expect(plate!.element.textContent).toContain('hi');
  expect(plate!.slide!.speaks).toBe(true);
  expect(layer.isUnread(nowMs)).toBe(false);
  // The larger plate has no room.
  plate!.element.classList.add(LABEL_NO_ROOM_CLASS);
  expect(layer.isUnread(nowMs)).toBe(true);
  pass(6);
  expect(layer.isUnread(nowMs)).toBe(false);
  expect(plate!.element.textContent).toBe('npc.tonik.name');
});

it('says his last word, goes a few steps home and is gone; without a word at once', () => {
  walkTo(98);
  pass(0.2);
  onPage();
  layer.say('home', 5, nowMs);
  layer.place(null, nowMs);
  expect([layer.position(), layer.isSeen]).toEqual([null, true]);
  pass(1);
  expect(figure().position.x).toBeCloseTo(98);
  pass(3);
  expect(figure().position.x).toBeLessThan(95);
  pass(1.2);
  expect([figure().visible, layer.isSeen, plates().length]).toEqual([false, false, 0]);
  walkTo(98);
  pass(0.2);
  expect(figure().position.x).toBeCloseTo(98);
  layer.place(null, nowMs);
  pass(0.05);
  expect(figure().visible).toBe(false);
});

it('comes back while he was leaving: one of him, where the server says', () => {
  walkTo(98);
  pass(0.2);
  onPage();
  layer.say('home', 5, nowMs);
  layer.place(null, nowMs);
  pass(2.5);
  walkTo(103);
  pass(0.2);
  expect(figure().position.x).toBeCloseTo(103);
  pass(5);
  expect(figure().visible).toBe(true);
});

it('throws from where he stands, only while he is there', () => {
  const thrown: unknown[] = [];
  setThrow(scene, ({ x }, id) => {
    thrown.push([Math.round(x), id]);
    return 0.45;
  });
  expect(layer.throwAt(7, SELF)).toBe(0);
  walkTo(97);
  pass(0.2);
  expect(layer.throwAt(8, { x: 97, z: 110 })).toBe(0.45);
  expect(thrown).toEqual([[97, 8]]);
});

it('nothing of him stays on the page or in the scene', () => {
  walkTo(97);
  pass(0.2);
  onPage();
  layer.leave();
  expect([figure().visible, plates().length]).toEqual([false, 0]);
  layer.dispose();
  expect(scene.children).toEqual([]);
});
