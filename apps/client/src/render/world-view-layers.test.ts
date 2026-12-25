/**
 * M4.20 (docs/modules/client-host.md): the real `WorldView`, only its renderer draws nothing, asks the layers of the
 * features at its places: frames, clicks, the pointer, names, loading, quality, the way out.
 */
import type { ZoneScene } from '@ronnage/content-schema';
import type { CollisionGrid } from '@ronnage/shared';
import { PerspectiveCamera, Vector3 } from 'three';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MobSnapshot, PlayerSnapshot } from '../net';
import { qualityProfile } from '../settings/quality';
import { installFakeDocument } from '../ui/admin/test-dom';
import type * as Renderer from './renderer';
import type { LayerPicks, PickRank, WorldLayer } from './world-layer';
import { WorldView } from './world-view';

/** What the view gives its renderer. */
interface Seam {
  frame: (dtS: number) => void;
  labels: (camera: PerspectiveCamera, width: number, height: number) => void;
}
const seam = vi.hoisted(() => ({}) as Seam);
const camera = new PerspectiveCamera(45, 1, 0.5, 200);
vi.mock('./renderer', async (original) => ({
  ...(await original<typeof Renderer>()),
  startRenderer: (...args: Parameters<typeof Renderer.startRenderer>) => {
    Object.assign(seam, { frame: args[3], labels: args[5] });
    return { camera, info: {}, setQuality: vi.fn(), setViewShift: vi.fn(), dispose: vi.fn() };
  },
}));

/** Where a thing stands, and its id. */
const CHEST = { id: -100, x: 0, z: 0 };
const POST = { id: -300, x: 10, z: 0 };
const SIZE_PX = 200;

function layerOf(id: string, rank: PickRank, at: typeof CHEST) {
  const calls = {
    update: vi.fn<WorldLayer['update']>(),
    collectPlates: vi.fn<NonNullable<WorldLayer['collectPlates']>>(),
    setPlatesHidden: vi.fn<NonNullable<WorldLayer['setPlatesHidden']>>(),
    setScene: vi.fn<NonNullable<WorldLayer['setScene']>>(),
    loadingNear: vi.fn<NonNullable<WorldLayer['loadingNear']>>(() => 1),
    applyQuality: vi.fn<NonNullable<WorldLayer['applyQuality']>>(),
    leave: vi.fn<WorldLayer['leave']>(),
    dispose: vi.fn<WorldLayer['dispose']>(),
  };
  const setHovered = vi.fn<LayerPicks['setHovered']>();
  /** Where the plate of the thing is drawn: a point of the page, null = nowhere. */
  const plate: { at: number | null } = { at: null };
  const layer: WorldLayer = {
    id,
    ...calls,
    picks: {
      rank,
      candidates: () => [{ ...at, y: 0, radius: 0.5, height: 1 }],
      plateAt: (x) => (x === plate.at ? at.id : null),
      setHovered,
    },
  };
  return { layer, setHovered, plate, ...calls };
}

let view: WorldView;
let container: ReturnType<typeof createContainer>;
const chests = () => layerOf('chests', 'object', CHEST);
const posts = () => layerOf('posts', 'last', POST);

function createContainer() {
  const listeners = new Map<string, (event: unknown) => void>();
  const classes = new Set<string>();
  const rect = { left: 0, top: 0, width: SIZE_PX, height: SIZE_PX };
  const element = {
    clientWidth: SIZE_PX,
    clientHeight: SIZE_PX,
    getBoundingClientRect: () => rect,
    querySelector: () => ({ getBoundingClientRect: () => rect }),
    addEventListener: (type: string, listener: (event: unknown) => void) =>
      void listeners.set(type, listener),
    removeEventListener: (type: string) => void listeners.delete(type),
    classList: {
      toggle: (name: string, on: boolean) => void (on ? classes.add(name) : classes.delete(name)),
    },
  };
  return { element: element as unknown as HTMLElement, listeners, classes };
}
/** Normalised device coordinates of a point on the ground. */
const ndc = ({ x, z }: { x: number; z: number }): [number, number] => {
  const at = new Vector3(x, 0.5, z).project(camera);
  return [at.x, at.y];
};
const pick = (at: { x: number; z: number }) => view.pick(...ndc(at));
const mob = (over: Partial<MobSnapshot>): MobSnapshot => ({
  id: 21,
  templateId: 'mob.wolf',
  nameKey: 'mob.wolf',
  level: 1,
  model: 'wolf',
  color: '#888888',
  scale: 1,
  x: 0,
  z: 0,
  heading: 0,
  moving: false,
  hpPct: 100,
  dead: false,
  aggressive: false,
  targetId: 0,
  rare: false,
  casting: '',
  castMs: 0,
  eventMob: false,
  ...over,
});
const player = (over: Partial<PlayerSnapshot>): PlayerSnapshot => ({
  id: 7,
  name: 'Miki',
  classId: 'class.warrior',
  x: 0,
  z: 0,
  heading: 0,
  moving: false,
  level: 1,
  hpPct: 100,
  dead: false,
  sitting: false,
  appearance: '',
  weapon: '',
  offhand: '',
  casting: '',
  castMs: 0,
  targetId: 0,
  ...over,
});

beforeEach(() => {
  installFakeDocument();
  camera.position.set(5, 40, 0.01);
  camera.lookAt(5, 0, 0);
  camera.updateMatrixWorld(true);
  container = createContainer();
  view = new WorldView(container.element, (key) => key, qualityProfile('low'));
});
afterEach(() => {
  view.dispose();
  delete (globalThis as { document?: unknown }).document;
});

it('a layer gets the map, every frame and the news about names and quality until it is taken away', () => {
  view.setZoneScene(null);
  const post = posts();
  const quality = vi.fn<() => unknown>();
  const layer = view.addLayer((ctx) => {
    quality.mockImplementation(ctx.quality);
    expect(ctx.scene).toBe(view.world.scene);
    expect(ctx.container).toBe(container.element);
    return post.layer;
  });
  expect(layer).toBe(post.layer);
  expect(post.setScene).toHaveBeenCalledExactlyOnceWith(null, null);
  expect(quality()).toBe(qualityProfile('low'));

  const scene: Pick<ZoneScene, 'props'> = { props: [] };
  const grid = {} as CollisionGrid;
  vi.spyOn(view.world, 'setZoneScene').mockReturnValue();
  view.setZoneScene(scene as ZoneScene, grid);
  expect(post.setScene).toHaveBeenLastCalledWith(scene, grid);

  view.setHome(3, 4);
  seam.frame(0.1);
  const frame = post.update.mock.lastCall![0];
  expect(frame).toMatchObject({ dtS: 0.1, self: null, focus: { x: 3, z: 4 } });
  // Nobody has said yet what the key may do.
  expect(frame.keyText()).toBeNull();
  let key: string | null = 'F';
  view.setNpcGate({ enabled: () => true, promptKey: () => null, objectKey: () => key });
  expect(frame.keyText()).toBe('F');
  key = null;
  expect(frame.keyText()).toBeNull();
  view.setSelf(7);
  view.upsertPlayer(player({ x: 12, z: 5 }));
  seam.frame(0.1);
  expect(post.update.mock.lastCall![0]).toMatchObject({
    self: { x: 12, z: 5 },
    focus: { x: 12, z: 5 },
  });

  seam.labels(camera, SIZE_PX, SIZE_PX);
  expect(post.collectPlates).toHaveBeenCalledOnce();
  const people = vi.spyOn(view.npcs, 'setPlatesHidden');
  view.setPlatesHidden(true);
  view.setPlatesHidden(false);
  expect(people.mock.calls).toEqual([[true], [false]]);
  view.setTalk('npc.reeve');
  view.setTalk(null);
  expect(post.setPlatesHidden.mock.calls).toEqual([[true], [false], [true], [false]]);
  view.applyQuality(qualityProfile('high'));
  expect(post.applyQuality).toHaveBeenCalledExactlyOnceWith(qualityProfile('high'));
  expect(quality()).toBe(qualityProfile('high'));

  view.clearPlayers();
  expect(post.leave).toHaveBeenCalledOnce();
  expect(post.dispose).not.toHaveBeenCalled();
  view.removeLayer(layer);
  expect(post.dispose).toHaveBeenCalledOnce();
  const { length } = post.update.mock.calls;
  seam.frame(0.1);
  expect(post.update).toHaveBeenCalledTimes(length);
});

it('a layer that throws in a frame is gone, the frame is drawn to its end and so is the next one (M6.5)', () => {
  vi.useFakeTimers();
  try {
    const chest = chests();
    const post = posts();
    chest.update.mockImplementation(() => {
      throw new Error('no lid');
    });
    view.addLayer(() => chest.layer);
    view.addLayer(() => post.layer);
    const drawn = vi.spyOn(view.world, 'updateView');
    seam.frame(0.1);
    // The way of every uncaught error: the console and the bug report, after the frame.
    expect(() => vi.runAllTimers()).toThrow('layer "chests" failed: Error: no lid');
    seam.frame(0.1);
    expect(vi.getTimerCount()).toBe(0);
    expect(
      [chest.update, chest.dispose, post.update, drawn].map((it) => it.mock.calls.length),
    ).toEqual([1, 1, 2, 2]);
  } finally {
    vi.useRealTimers();
  }
});

it('the sky follows the time of the world once somebody says it, before that the clock of the computer', () => {
  const sky = vi.spyOn(view.world.atmosphere, 'update');
  seam.frame(0.1);
  expect(sky.mock.lastCall![3]).toBeUndefined();
  view.setWorldClock(() => 5_000);
  seam.frame(0.1);
  expect(sky.mock.lastCall![3]).toBe(5_000);
});

it('the end of the view is the end of its layers', () => {
  const chest = chests();
  view.addLayer(() => chest.layer);
  view.dispose();
  expect(chest.dispose).toHaveBeenCalledOnce();
});

it('the covered world waits for what a layer still loads', () => {
  const chest = chests();
  view.addLayer(() => chest.layer);
  seam.frame(0.1);
  expect(chest.loadingNear).not.toHaveBeenCalled();
  void view.cover();
  seam.frame(0.1);
  expect(chest.loadingNear).toHaveBeenCalledOnce();
  view.uncover();
});

it('a click: a thing like an object before a corpse and behind a creature, a post after everything', () => {
  const [chest, post] = [chests(), posts()];
  view.addLayer(() => post.layer);
  view.addLayer(() => chest.layer);
  expect(pick(CHEST)).toBe(CHEST.id);
  expect(pick(POST)).toBe(POST.id);
  expect(pick({ x: 5, z: 0 })).toBeNull();
  const stands = (over: Partial<MobSnapshot>) => {
    view.upsertMob(mob(over));
    seam.frame(0.1);
  };
  for (const thing of [CHEST, POST]) {
    stands({ x: thing.x, dead: false, id: 20 - thing.id });
    expect(pick(thing), `${thing.id} under a creature`).toBe(20 - thing.id);
    stands({ x: thing.x, dead: true, hpPct: 0, id: 20 - thing.id });
    expect(pick(thing), `${thing.id} under a corpse`).toBe(thing.id);
    view.removeMob(20 - thing.id);
  }
  // Both at one place: the object is asked first.
  view.removeLayer(post.layer);
  const same = layerOf('posts', 'last', { ...CHEST, id: POST.id });
  view.addLayer(() => same.layer);
  expect(pick(CHEST)).toBe(CHEST.id);
  // The plates count where nothing is hit; the one of an object first.
  const free = { x: 5, z: 0 };
  const px = ((ndc(free)[0] + 1) / 2) * SIZE_PX;
  same.plate.at = px;
  expect(pick(free)).toBe(POST.id);
  chest.plate.at = px;
  expect(pick(free)).toBe(CHEST.id);
});

/** `px` right of the place, for a finger. */
const touch = (at: { x: number; z: number }, px = 0) => {
  const [x, y] = ndc(at);
  return view.pick(x + (px * 2) / SIZE_PX, y, 22);
};

it('a finger: of two creatures under it the nearer one on the screen, a mouse takes the nearer one to the camera', () => {
  // Seen from above the tall one reaches up to the camera and covers its neighbour.
  view.upsertMob(mob({ id: 21, x: 5, scale: 3 }));
  view.upsertMob(mob({ id: 22, x: 6.2 }));
  seam.frame(0.1);
  expect(pick({ x: 6.2, z: 0 })).toBe(21);
  expect(touch({ x: 6.2, z: 0 })).toBe(22);
  expect(touch({ x: 5, z: 0 })).toBe(21);
  // A dead one is no rival.
  view.upsertMob(mob({ id: 22, x: 6.2, dead: true, hpPct: 0 }));
  seam.frame(0.1);
  expect(touch({ x: 6.2, z: 0 })).toBe(21);
});

it('a finger beside something small still hits it, up to 22 px, and what can be used before a corpse', () => {
  const [chest, post] = [chests(), posts()];
  view.addLayer(() => chest.layer);
  view.addLayer(() => post.layer);
  expect(touch(CHEST, 20)).toBe(CHEST.id);
  expect(touch(CHEST, 23)).toBeNull();
  expect(touch(POST, -20)).toBe(POST.id);
  // The corpse is nearer to the finger than the chest.
  view.upsertMob(mob({ id: 21, x: 3, dead: true, hpPct: 0 }));
  seam.frame(0.1);
  const between = { x: 1.9, z: 0 };
  expect(pick(between)).toBeNull();
  expect(touch(between)).toBe(CHEST.id);
  view.removeLayer(chest.layer);
  expect(touch(between)).toBe(21);
});

it('a bot of the server takes a finger only on its body, and after everything else', () => {
  view.upsertPlayer(player({ id: 9, x: 5, bot: true }));
  seam.frame(0.1);
  expect(touch({ x: 5, z: 0 })).toBe(9);
  expect(touch({ x: 5, z: 0 }, 15)).toBeNull();
  view.upsertMob(mob({ id: 21, x: 6.8 }));
  seam.frame(0.1);
  expect(pick({ x: 5, z: 0 })).toBe(9);
  expect(touch({ x: 5, z: 0 })).toBe(21);
});

it('says the name of what one can use: a drop and the things of the layers', () => {
  const chest = chests();
  Object.assign(chest.layer.picks!, {
    nameOf: (id: number) => (id === CHEST.id ? 'the chest' : null),
  });
  view.addLayer(() => posts().layer);
  view.addLayer(() => chest.layer);
  expect(view.nameOf(CHEST.id)).toBe('the chest');
  expect(view.nameOf(POST.id)).toBeNull();
  view.upsertLoot({
    id: 31,
    itemId: 'item.wolf_pelt',
    nameKey: 'item.wolf_pelt.name',
    rarity: 'common',
    qty: 1,
    x: 0,
    z: 0,
    ownerId: 0,
    isProtected: false,
    expiring: false,
  });
  expect(view.nameOf(31)).toBeTruthy();
  expect(view.nameOf(-1000)).toBeNull();
});

it('the resting pointer lights the thing under it and becomes a hand, over a creature it does not', () => {
  const post = posts();
  view.addLayer(() => post.layer);
  view.setNpcGate({ enabled: () => true, promptKey: () => null });
  const move = (at: { x: number; z: number }) => {
    const [x, y] = ndc(at);
    container.listeners.get('pointermove')!({
      clientX: ((x + 1) / 2) * SIZE_PX,
      clientY: ((1 - y) / 2) * SIZE_PX,
      buttons: 0,
    });
    seam.frame(0.1);
  };
  move(POST);
  expect(post.setHovered).toHaveBeenLastCalledWith(POST.id);
  expect(container.classes.has('viewport--person')).toBe(true);
  view.upsertMob(mob({ id: 21, x: 0 }));
  seam.frame(0.1);
  move({ x: 0, z: 0 });
  expect(pick({ x: 0, z: 0 })).toBe(21);
  expect(post.setHovered).toHaveBeenLastCalledWith(null);
  expect(container.classes.has('viewport--person')).toBe(false);
});
