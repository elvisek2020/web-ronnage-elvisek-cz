/** What a layer of the 3D world needs of a page and of a frame in a unit test: a plate that is only names, a ground, a character. */
import { Scene } from 'three';
import { vi } from 'vitest';
import { DEFAULT_RENDER_QUALITY } from './render-quality';
import type { LayerContext, LayerFrame, WorldLayer } from './world-layer';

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
export const stubPlates = (): void =>
  void vi.stubGlobal('document', { createElement: () => new FakeNode() });

export function layerContext(): LayerContext & { readonly scene: Scene } {
  const quality = () => DEFAULT_RENDER_QUALITY;
  return { scene: new Scene(), t: (key) => key, container: null as never, quality };
}

/** Lets `seconds` pass in steps of a tenth, with the character at `self`. */
export function pass(layer: WorldLayer, seconds: number, self: LayerFrame['focus']): void {
  for (let left = seconds; left > 1e-6; left -= 0.1)
    layer.update({
      ...{ dtS: 0.1, nowMs: 0, heightAt: (x) => x / 10, self, focus: self },
      keyText: () => 'F',
    });
}

export const picksOf = (layer: WorldLayer): number[] => [
  ...new Set([...(layer.picks?.candidates() ?? [])].map(({ id }) => id)),
];
