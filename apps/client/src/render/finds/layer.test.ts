import { readFileSync } from 'node:fs';
import { Scene, type Mesh } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { PICK_IDS } from '../pick-ids';
import { DEFAULT_RENDER_QUALITY } from '../render-quality';
import { FindThings } from './layer';
import {
  FIND_SHAPES,
  sandHeapGeometry,
  sandThingGeometry,
  SHELF,
  shelfGeometry,
  shelfSlot,
} from './shapes';

/** The plates are the only thing of the page. */
class FakeNode {
  className = '';
  textContent = '';
  hidden = false;
  isConnected = false;
  style: Record<string, string> = {};
  readonly ownerDocument = { defaultView: { Element: FakeNode, HTMLElement: FakeNode } };
  private readonly names = new Set<string>();
  readonly classList = {
    toggle: (name: string, on: boolean) => (on ? this.names.add(name) : this.names.delete(name)),
  };
  append(): void {}
  remove(): void {}
  setAttribute(): void {}
  addEventListener(): void {}
}
vi.stubGlobal('document', { createElement: () => new FakeNode() });

/** `zone.tide.finds.ids` of the real content; the client has no reader of YAML. */
const zone = readFileSync(
  new URL('../../../../../content/zones/greenhollow.yaml', import.meta.url),
  'utf8',
);
const ids = /\n {2}finds:\n {4}ids:\n((?: {6}- \w+\n)+)/.exec(zone)![1]!.match(/\w+/g)!;

function make() {
  const scene = new Scene();
  const state = { hand: null as 'find' | 'shelf' | null, digging: false };
  const layer = new FindThings(
    { scene, t: (key) => key, container: null as never, quality: () => DEFAULT_RENDER_QUALITY },
    {
      ...{ findLabel: 'a thing', shelfLabel: 'the shelf', calm: false },
      atHand: () => state.hand,
      digging: () => state.digging,
    },
  );
  const frame = (self = { x: 10, z: 10 }, dtS = 0.1) =>
    layer.update({ dtS, nowMs: 0, heightAt: () => 2, self, focus: self, keyText: () => 'F' });
  const mesh = (name: string) => scene.getObjectByName(name) as Mesh | undefined;
  const picks = () => [...new Set([...layer.picks.candidates()].map(({ id }) => id))];
  const plates = () => {
    const out: { id: number }[] = [];
    layer.collectPlates(out as never);
    return out.map(({ id }) => PICK_IDS.findPlate.indexOf(id));
  };
  return { frame, layer, mesh, picks, plates, scene, state };
}

describe('the things of the real content', () => {
  it('have a shape of their own, and no shape is left over', () => {
    expect(Object.keys(FIND_SHAPES).sort()).toEqual([...ids].sort());
    expect(ids).toHaveLength(16);
  });

  it('fit their place on the shelf and are cheap', () => {
    const places = new Set<string>();
    for (const [index, id] of ids.entries()) {
      const [x, y] = shelfSlot(index, ids.length);
      places.add(`${x} ${y}`);
      // The camera looks down on the roof: the top board fills last.
      if (index < 12) expect(y, id).toBeLessThan(1.1);
      const thing = sandThingGeometry(id)!;
      thing.computeBoundingBox();
      const { max, min } = thing.boundingBox!;
      // 2.1 times larger than on the shelf, where there are 38 cm to the next one and 45 to the board above.
      expect(max.x - min.x, id).toBeLessThan(2.1 * 0.46);
      expect(max.y, id).toBeLessThan(2.1 * 0.42);
      expect(min.y, id).toBeLessThan(0);
    }
    expect(places.size).toBe(16);
    const all = shelfGeometry({ x: 0, y: 0, z: 0 }, ids, new Set(ids))!;
    expect(all.getIndex()!.count / 3).toBeLessThan(9_000);
    all.computeBoundingBox();
    expect(all.boundingBox!.max.x).toBeLessThan(SHELF.width / 2 + 0.2);
    expect(sandHeapGeometry()!.getIndex()!.count / 3).toBeLessThan(600);
  });
});

describe('the layer', () => {
  it('without a find and a shelf draws nothing and takes no click', () => {
    const { frame, layer, mesh, picks, plates, scene } = make();
    frame();
    expect([mesh('find:thing'), mesh('find:shelf'), picks(), plates()]).toEqual([
      undefined,
      undefined,
      [],
      [],
    ]);
    layer.dispose();
    expect(scene.children).toEqual([]);
  });

  it('the thing lies on its ground, says so near by, and goes with a light that ends', () => {
    const { frame, layer, mesh, picks, plates, state } = make();
    layer.setThing({ id: 'tin_gull', x: 16, z: 10 });
    frame();
    expect(mesh('find:thing')!.position.toArray()).toEqual([16, 2, 10]);
    expect(picks()).toEqual([PICK_IDS.find.id(0)]);
    expect(plates()).toEqual([0]);
    state.digging = true;
    frame();
    expect(plates()).toEqual([]);
    state.digging = false;
    frame({ x: 60, z: 10 });
    expect(plates()).toEqual([]);
    frame({ x: 200, z: 10 });
    expect(mesh('find:thing')!.visible).toBe(false);
    layer.setThing(null, true);
    frame();
    expect([mesh('find:thing'), picks()]).toEqual([undefined, []]);
    frame({ x: 10, z: 10 }, 2);
    layer.dispose();
  });

  it('the shelf shows what the character has: a new thing is a new mesh, nothing of the old one stays', () => {
    const { frame, layer, mesh, picks, scene } = make();
    layer.setShelf({ x: 12, z: 10 }, ids, []);
    frame();
    const empty = mesh('find:shelf')!.geometry.getIndex()!.count;
    layer.setShelf({ x: 12, z: 10 }, ids, ['tin_gull']);
    frame();
    expect(mesh('find:shelf')!.geometry.getIndex()!.count).toBeGreaterThan(empty);
    let shelves = 0;
    scene.traverse(({ name }) => void (shelves += name === 'find:shelf' ? 1 : 0));
    expect(shelves).toBe(1);
    expect(picks()).toEqual([PICK_IDS.find.id(1)]);
    layer.leave();
    expect(mesh('find:shelf')).toBeUndefined();
    layer.dispose();
  });
});
