import { Scene, type PerspectiveCamera } from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { QUALITY_PROFILES } from '../settings/quality';
import { startRenderer } from './renderer';

/** The drawing buffer and the loop, without a graphics card. */
const card = vi.hoisted(() => ({
  ratio: 0,
  loop: null as ((timestamp: number) => void) | null,
  corners: [] as number[],
  /** Ratio of every picture that was drawn. */
  drawn: [] as number[],
  mode: 'none',
}));

vi.mock('three', async (original) => ({
  ...(await original<object>()),
  WebGLRenderer: class {
    domElement = Object.assign(new EventTarget(), { remove: () => undefined });
    getContext = () => ({
      getExtension: (name: string) =>
        name === 'WEBGL_provoking_vertex'
          ? {
              FIRST_VERTEX_CONVENTION_WEBGL: 0x8e4d,
              provokingVertexWEBGL: (mode: number) => void card.corners.push(mode),
            }
          : null,
    });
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
    get mode() {
      return card.mode;
    },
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

const touch = vi.hoisted(() => ({ on: false }));
vi.mock('../input/touch-mode', async (original) => ({
  ...(await original<object>()),
  isTouchMode: () => touch.on,
}));

afterEach(() => {
  card.mode = 'none';
  touch.on = false;
  vi.unstubAllGlobals();
});

function start(screen: { devicePixelRatio: number }) {
  vi.stubGlobal('window', screen);
  vi.stubGlobal('document', new EventTarget());
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = () => undefined;
      disconnect = () => undefined;
    },
  );
  let canvas: EventTarget | null = null as EventTarget | null;
  const append = (element: EventTarget) => void (canvas ??= element);
  const container = { append, clientWidth: 1200, clientHeight: 800 };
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
  return { view, canvas };
}

it('another monitor or a zoomed page: the next picture has the density of the screen it is on', () => {
  const screen = { devicePixelRatio: 1 };
  card.corners.length = 0;
  const { view, canvas } = start(screen);
  // Flat values come from the first corner, also after the browser gave a lost picture back.
  expect(card.corners).toEqual([0x8e4d]);
  canvas?.dispatchEvent(new Event('webglcontextlost'));
  canvas?.dispatchEvent(new Event('webglcontextrestored'));
  expect(card.corners).toEqual([0x8e4d, 0x8e4d]);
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

it('finds out by itself that the computer is too slow, and forgets it with another quality', () => {
  card.mode = 'full';
  const { view } = start({ devicePixelRatio: 1 });
  let nowMs = 0;
  let n = 0;
  // About 25 pictures a second, now and then a shorter step, as from a computer that just does not keep up.
  const play = (seconds: number) => {
    for (const endMs = nowMs + seconds * 1000; nowMs < endMs;)
      card.loop?.((nowMs += n++ % 12 ? 41.7 : 25));
  };
  play(5);
  expect(view.slowRate).toBeNull();
  play(40);
  expect(view.slowRate).toBeGreaterThan(20);
  expect(view.slowRate).toBeLessThan(30);
  view.setQuality(QUALITY_PROFILES.medium);
  expect(view.slowRate).toBeNull();
  play(40);
  expect(view.slowRate).not.toBeNull();
  view.setQuality(QUALITY_PROFILES.high);
  touch.on = true;
  play(40);
  expect(view.slowRate).toBeNull();
  view.dispose();
});
