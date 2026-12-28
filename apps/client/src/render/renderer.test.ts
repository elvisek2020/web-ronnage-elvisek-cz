import { Scene, type PerspectiveCamera } from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { QUALITY_PROFILES } from '../settings/quality';
import { startRenderer } from './renderer';

/** The drawing buffer and the loop, without a graphics card. */
const card = vi.hoisted(() => ({
  ratio: 0,
  loop: null as ((timestamp: number) => void) | null,
  /** Ratio of every picture that was drawn. */
  drawn: [] as number[],
}));

vi.mock('three', async (original) => ({
  ...(await original<object>()),
  WebGLRenderer: class {
    domElement = Object.assign(new EventTarget(), { remove: () => undefined });
    capabilities = { getMaxAnisotropy: () => 8 };
    shadowMap = {};
    info = { reset: () => undefined, render: {}, memory: {} };
    setPixelRatio = (ratio: number) => void (card.ratio = ratio);
    getPixelRatio = () => card.ratio;
    setSize = () => undefined;
    setAnimationLoop = (loop: typeof card.loop) => void (card.loop = loop);
    dispose = () => undefined;
  },
}));
vi.mock('./atmosphere', async (original) => ({
  ...(await original<object>()),
  createPostPipeline: () => ({
    mode: 'none',
    setMode: () => undefined,
    setSize: () => undefined,
    render: () => card.drawn.push(card.ratio),
    dispose: () => undefined,
  }),
}));
vi.mock('./label-layer', () => ({
  LabelLayer: class {
    domElement = { remove: () => undefined };
    setSize = () => undefined;
    render = () => undefined;
  },
}));

afterEach(() => vi.unstubAllGlobals());

it('another monitor or a zoomed page: the next picture has the density of the screen it is on', () => {
  const screen = { devicePixelRatio: 1 };
  vi.stubGlobal('window', screen);
  vi.stubGlobal('document', new EventTarget());
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = () => undefined;
      disconnect = () => undefined;
    },
  );
  const container = { append: () => undefined, clientWidth: 1200, clientHeight: 800 };
  const rig = { apply: (camera: PerspectiveCamera) => void camera.position.set(0, 5, 5) };
  const view = startRenderer(
    container as unknown as HTMLElement,
    new Scene(),
    rig,
    undefined,
    QUALITY_PROFILES.high,
    undefined,
    false,
  );
  let nowMs = 0;
  const picture = () => {
    card.loop?.((nowMs += 100));
    return card.drawn.at(-1);
  };
  const cap = QUALITY_PROFILES.high.pixelRatioCap;
  expect(picture()).toBe(1);
  screen.devicePixelRatio = 2;
  expect(picture()).toBe(Math.min(2, cap));
  expect(cap).toBeGreaterThan(1);
  screen.devicePixelRatio = 1;
  expect(picture()).toBe(1);
  // One and the same screen: nothing is made again.
  const again = vi.spyOn(view.camera, 'clearViewOffset');
  picture();
  expect(again).not.toHaveBeenCalled();
  screen.devicePixelRatio = 1.25;
  picture();
  expect(again).toHaveBeenCalledTimes(1);
  view.dispose();
});
