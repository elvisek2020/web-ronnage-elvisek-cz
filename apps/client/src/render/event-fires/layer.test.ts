import { Scene, type InstancedBufferGeometry, type Mesh } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { chainEntry, TEST_CHAIN_ZONE, TEST_GUIDE } from '../../events/chain-fixture';
import { stepNow } from '../../events/step-now';
import { nightLightSources } from '../atmosphere/night-lights';
import { PICK_IDS } from '../pick-ids';
import { DEFAULT_RENDER_QUALITY } from '../render-quality';
import { EventFires } from './layer';

/** The plate is the only thing of the page. */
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
    contains: (name: string) => this.names.has(name),
  };
  append(): void {}
  remove(): void {}
  setAttribute(): void {}
  addEventListener(): void {}
}
vi.stubGlobal('document', { createElement: () => new FakeNode() });

const step = (over: Parameters<typeof chainEntry>[0] = {}, level = 5) =>
  stepNow(chainEntry(over), TEST_GUIDE, { level, zoneId: TEST_CHAIN_ZONE });

function make({ calm = false, hand = null as number | null, busy = false } = {}) {
  const scene = new Scene();
  const state = { hand, busy };
  const layer = new EventFires(
    { scene, t: (key) => key, container: null as never, quality: () => DEFAULT_RENDER_QUALITY },
    {
      lampLabel: 'a lamp',
      label: 'put it out',
      atHand: () => state.hand,
      busy: () => state.busy,
      calm,
    },
  );
  const frame = (seconds = 0.1, self = { x: 80, z: 104 }) => {
    for (let left = seconds; left > 0; left -= 0.1)
      layer.update({
        dtS: 0.1,
        nowMs: 0,
        heightAt: (x) => x / 10,
        self,
        focus: self,
        keyText: () => 'F',
      });
  };
  const fires = () => {
    const found: Mesh[] = [];
    scene.traverse((node) => {
      if (node.name.startsWith('event-fire:')) found.push(node as Mesh);
    });
    return found;
  };
  const smoke = () => {
    const mesh = scene.getObjectByName('event-fires:smoke') as Mesh<InstancedBufferGeometry>;
    return mesh.visible ? mesh.geometry.instanceCount : 0;
  };
  const picks = () => [...new Set([...layer.picks.candidates()].map(({ id }) => id))];
  return { layer, scene, state, frame, fires, smoke, picks };
}

describe('the fires of an event (R2.3)', () => {
  it('stand on the ground at every point, smoke and light the night', () => {
    const lights = nightLightSources().size;
    const { fires, frame, layer, smoke } = make();
    layer.setStep(step(), true);
    frame();
    expect(fires().map(({ position: { x, y, z } }) => [x, y, z])).toEqual([
      [80, 8, 100],
      [90, 9, 100],
      [80, 8, 112],
    ]);
    expect(smoke() % 3).toBe(0);
    expect(smoke()).toBeGreaterThan(30);
    expect(nightLightSources().size).toBe(lights + 3);
    layer.dispose();
    expect(nightLightSources().size).toBe(lights);
  });

  it('one that was put out is another heap, has no light and cannot be clicked', () => {
    const { fires, frame, layer, picks } = make();
    layer.setStep(step(), true);
    frame();
    const burning = fires()[1]!.geometry;
    const lights = nightLightSources().size;
    layer.setStep(step({ out: [1] }), false);
    frame();
    expect(fires()[1]!.geometry).not.toBe(burning);
    expect(fires()[0]!.geometry).toBe(burning);
    expect(nightLightSources().size).toBe(lights - 1);
    expect(picks()).toEqual([PICK_IDS.eventFire.id(0), PICK_IDS.eventFire.id(2)]);
    expect(layer.picks.nameOf?.(PICK_IDS.eventFire.id(1))).toBeNull();
    layer.dispose();
  });

  it('can be clicked only while the step runs, and only from the level on', () => {
    const { frame, layer, picks } = make();
    for (const [now, count] of [
      [step({ phase: 'announced' }), 0],
      [step({}, 4), 0],
      [step(), 3],
      [step({ phase: 'failure' }), 0],
    ] as const) {
      layer.setStep(now, true);
      frame();
      expect(picks()).toHaveLength(count);
    }
    layer.dispose();
  });

  it('the heaps go a moment after the step is over; the same step again starts afresh', () => {
    const { fires, frame, layer, smoke } = make();
    layer.setStep(step(), true);
    frame();
    layer.setStep(null, false);
    frame(0.5);
    expect(fires()).toHaveLength(3);
    layer.setStep(step({ phase: 'announced' }), false);
    frame();
    expect(fires()).toHaveLength(3);
    layer.setStep(null, false);
    frame(4);
    expect(fires()).toHaveLength(0);
    expect(smoke()).toBe(0);
    layer.dispose();
  });

  it('says what to do at the nearest one, with the key at hand, and nothing while one is put out', () => {
    const { frame, layer, state } = make();
    const plates = () => {
      const out: { id: number; object: { position: { x: number } } }[] = [];
      layer.collectPlates(out as never);
      return out;
    };
    layer.setStep(step(), true);
    frame(0.1, { x: 80, z: 80 });
    expect(plates()).toHaveLength(0);
    frame(0.1, { x: 88, z: 98 });
    expect(plates()[0]?.object.position.x).toBe(90);
    state.busy = true;
    frame(0.1, { x: 88, z: 98 });
    expect(plates()).toHaveLength(0);
    state.busy = false;
    layer.setPlatesHidden(true);
    frame(0.1, { x: 88, z: 98 });
    expect(plates()).toHaveLength(0);
    layer.dispose();
  });

  it('without motion the smoke stands still and goes with its fire', () => {
    const { frame, layer, smoke } = make({ calm: true });
    layer.setStep(step(), true);
    frame();
    const all = smoke();
    layer.setStep(step({ out: [0] }), false);
    frame();
    expect(smoke()).toBe((all / 3) * 2);
    layer.dispose();
  });

  it('nothing stays when the room is gone', () => {
    const { fires, layer, frame, scene } = make();
    layer.setStep(step(), true);
    frame();
    layer.leave();
    expect(fires()).toHaveLength(0);
    layer.dispose();
    expect(scene.children).toHaveLength(0);
  });
});
