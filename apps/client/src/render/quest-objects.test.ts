/** M6.1: quest objects in the scene, the glue for the app and the models (no WebGL, fake document). */
import { QUEST_OBJECT_MODELS } from '@ronnage/content-schema';
import { Mesh, Scene, type BufferAttribute, type Object3D } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OpenQuestObject } from '../quests/contracts';
import { entry, logOf, testStore } from '../quests/quest-fixture';
import { installFakeDocument } from '../ui/admin/test-dom';
import type { AssetRegistry } from './assets/asset-registry';
import { nightLightSources } from './atmosphere/night-lights';
import type { NameplateRef } from './nameplate-declutter';
import { GLOW_OUT_S } from './quest-glow';
import {
  questAnchorOf,
  RUNE_SIGNS,
  QUEST_SHAPE_LOOKS,
  questModelGeometry,
  questShapeOf,
} from './quest-models';
import { holdBowl } from './figures/ember-state';
import { MAX_SHOWN, QuestObjects } from './quest-objects';
import { attachQuestWorld, QUEST_MOMENTS, type QuestWorldHost } from './quest-world';
import { markScale, MARK_FAR_SCALE } from './quest-marks';
import { nearestWanted, WANTED_SHOWN } from './mobs';
import { PICK_IDS } from './pick-ids';

const NO_FILES: AssetRegistry = {
  model: () => Promise.reject(new Error('none')),
  peekModel: () => null,
  texture: () => Promise.reject(new Error('none')),
  atlas: () => Promise.reject(new Error('none')),
  peekAtlas: () => null,
  prefetch() {},
  dispose() {},
};
const flat = () => 0;

const thing = (over: Partial<OpenQuestObject> = {}): OpenQuestObject => ({
  questId: 'quest.a',
  objectiveId: 'a',
  objectId: 'wild_thyme',
  model: 'herb',
  label: 'Natrhej mateřídoušku',
  points: [
    { x: 10, z: 10, index: 0 },
    { x: 20, z: 10, index: 1 },
    { x: 200, z: 10, index: 2 },
  ],
  ...over,
});

beforeEach(() => {
  installFakeDocument();
});
afterEach(() => {
  delete (globalThis as { document?: unknown }).document;
});

describe('quest models', () => {
  it.each([...QUEST_OBJECT_MODELS, 'lost_lantern' as const])('%s stands on the ground', (shape) => {
    for (const used of [false, true]) {
      const geometry = questModelGeometry(shape, 1, used);
      geometry.computeBoundingBox();
      const { min, max } = geometry.boundingBox!;
      const size = max.clone().sub(min);
      expect(geometry.getAttribute('position').count).toBeLessThan(9_000);
      // The coach is half buried.
      expect(min.y).toBeGreaterThan(shape === 'sunk_coach' ? -0.6 : -0.4);
      expect(min.y).toBeLessThan(shape === 'wisp' ? 1.3 : 0.35);
      // A ring round the stone, whose ground is closed, a coach with its shafts and a boat.
      const large: Partial<Record<typeof shape, number>> = {
        word_stone: 4.5,
        sunk_coach: 4,
        patrol_boat: 3.5,
      };
      const most = large[shape] ?? 3;
      expect(Math.max(size.x, size.z)).toBeLessThan(most);
      for (const name of ['position', 'normal', 'color', 'questGlow', 'questMove']) {
        const { array } = geometry.getAttribute(name) as BufferAttribute;
        expect(Array.from(array).every(Number.isFinite), name).toBe(true);
      }
      geometry.dispose();
    }
  });

  it('a lost lantern lies in the grass, the others stay lit', () => {
    expect(questShapeOf('patrol_lantern', 'lantern')).toBe('lost_lantern');
    expect(questShapeOf('pier_lantern', 'lantern')).toBe('lantern');
    expect(QUEST_SHAPE_LOOKS.lantern.stays).toBe(true);
    expect(QUEST_SHAPE_LOOKS.lost_lantern.stays).toBe(false);
  });

  it('has nine different signs', () => {
    expect(new Set(RUNE_SIGNS.map((sign) => JSON.stringify(sign))).size).toBe(9);
  });
});

it('R2.4: what goes into the bowl waits until the last words of the guardian are over', () => {
  const objects = new QuestObjects(new Scene(), {
    registry: NO_FILES,
    models: false,
    reducedMotion: false,
  });
  const at = { x: 9, z: 10 };
  const points = [{ x: 10, z: 10, index: 0 }];
  objects.setObjects([
    thing({ objectId: 'three_things', model: 'fire_bowl', points }),
    thing({ points: [{ x: 14, z: 10, index: 0 }] }),
  ]);
  const near = (nowMs: number) => {
    objects.update(1, nowMs, flat, at, () => null);
    return objects.nearest(at, 20)?.objectId;
  };
  holdBowl(5000);
  expect(near(1000)).toBe('wild_thyme');
  expect(near(4900)).toBe('wild_thyme');
  expect(near(5100)).toBe('three_things');
  holdBowl(0);
  objects.dispose();
});

describe('quest marks', () => {
  it('shrinks from 12 to 60 m', () => {
    expect(markScale(0)).toBe(1);
    expect(markScale(12)).toBe(1);
    expect(markScale(60)).toBeCloseTo(MARK_FAR_SCALE);
    expect(markScale(36)).toBeCloseTo((1 + MARK_FAR_SCALE) / 2);
  });

  it('points out the nearest wanted creatures that live', () => {
    const mobs = Array.from({ length: 20 }, (_, i) => ({
      id: i,
      templateId: i % 2 ? 'mob.wolf' : 'mob.boar',
      dead: i === 1,
      x: i,
      z: 0,
    }));
    const wolves = nearestWanted(mobs, new Set(['mob.wolf']), { x: 0, z: 0 });
    expect([...wolves]).toEqual([3, 5, 7, 9, 11, 13, 15, 17, 19]);
    const both = nearestWanted(mobs, new Set(['mob.wolf', 'mob.boar']), { x: 0, z: 0 });
    expect(both.size).toBe(WANTED_SHOWN);
  });
});

describe('QuestObjects', () => {
  const setup = (options = {}) => {
    const scene = new Scene();
    const objects = new QuestObjects(scene, {
      registry: NO_FILES,
      models: false,
      reducedMotion: false,
      ...options,
    });
    let nowMs = 0;
    const self = { x: 12, z: 10 };
    const step = (dtS = 0.3, key: string | null = null) => {
      nowMs += dtS * 1000;
      objects.update(dtS, nowMs, flat, self, () => key);
    };
    const meshes = () => {
      const out: Object3D[] = [];
      scene.traverse((node) => {
        if (node instanceof Mesh && node.parent?.name.startsWith('quest-object:')) {
          out.push(node as Object3D);
        }
      });
      return out;
    };
    const plates = () => {
      const out: NameplateRef[] = [];
      objects.collectPlates(out);
      return out;
    };
    return { scene, objects, self, step, meshes, plates, now: () => nowMs };
  };

  it('shows the near points only and picks them', () => {
    const { objects, step, meshes, self } = setup();
    objects.setObjects([thing()]);
    step();
    expect(meshes()).toHaveLength(2);
    expect([...objects.pickCandidates()].map(({ id }) => id)).toEqual([
      PICK_IDS.questObject.id(0),
      PICK_IDS.questObject.id(1),
    ]);
    expect(objects.nearest(self, 3)).toEqual({ objectId: 'wild_thyme', index: 0, x: 10, z: 10 });
    expect(objects.nearest({ x: 15, z: 10 }, 3)).toBeNull();
    expect(objects.refOf(PICK_IDS.questObject.id(1))?.index).toBe(1);
    expect(objects.refOf(PICK_IDS.questObject.id(7))).toBeNull();
    expect(objects.stats()).toEqual({ points: 2, drawCalls: 4 });
  });

  it('draws a sign on the thing of the scene and keeps the point on the ground', () => {
    const { objects, step, self, plates } = setup();
    const at = { x: 12, z: 11, index: 0 };
    objects.setObjects([thing({ objectId: 'tower_rune', model: 'rune_glow', points: [at] })]);
    step(0.3, 'G');
    const anchor = questAnchorOf('tower_rune')!;
    const ref = objects.nearest(self, 3)!;
    expect(ref).toMatchObject({ x: 12, z: 11 });
    const place = objects.placeOf(ref)!;
    expect(place).toMatchObject({ x: 12 + anchor.dx, z: 11 + anchor.dz });
    expect(plates()[0]?.object.position).toMatchObject({ x: place.x, z: place.z });
    // The sign and the ring in front of it are one object.
    const picks = [...objects.pickCandidates()];
    expect(picks).toHaveLength(2);
    expect(new Set(picks.map(({ id }) => id)).size).toBe(1);
  });

  it('stays within the budget and counts a point wanted twice once', () => {
    const { objects, step, meshes } = setup();
    const points = Array.from({ length: 8 }, (_, index) => ({ x: 10 + index, z: 10, index }));
    objects.setObjects([
      thing({ points }),
      thing({ questId: 'quest.b', points }),
      thing({ objectId: 'cone', points }),
    ]);
    step();
    expect(meshes()).toHaveLength(MAX_SHOWN);
  });

  it('a used point flares up and is gone, one of a dropped quest goes at once', () => {
    const { objects, step, meshes, now } = setup();
    objects.setObjects([thing()]);
    step();
    objects.used('wild_thyme', 0, now());
    objects.setObjects([thing({ points: [{ x: 20, z: 10, index: 1 }] })]);
    step();
    expect([...objects.pickCandidates()]).toHaveLength(1);
    step(GLOW_OUT_S);
    step(0.1);
    expect(meshes()).toHaveLength(1);
  });

  it('the last lantern keeps burning until the character is gone, a spare one never lights up', () => {
    const { objects, step, meshes, now, self } = setup();
    const lantern = thing({ objectId: 'pier_lantern', model: 'lantern' });
    objects.setObjects([lantern]);
    step();
    const before = nightLightSources().size;
    objects.used('pier_lantern', 1, now());
    // The goal is reached: the store drops the used point and the spare one together.
    objects.setObjects([]);
    step();
    step(GLOW_OUT_S + 1);
    step(0.1);
    expect(meshes().map(({ parent }) => parent?.name)).toEqual(['quest-object:pier_lantern:1']);
    expect(nightLightSources().size).toBe(before + 1);
    expect(objects.nearest(self, 50)).toBeNull();
    // Another preset of the graphics changes nothing about it.
    objects.setModels(true);
    step();
    expect(meshes()).toHaveLength(1);
    expect(nightLightSources().size).toBe(before + 1);
    self.x = 300;
    step();
    expect(meshes()).toHaveLength(0);
    expect(nightLightSources().size).toBe(before);
  });

  it('has narrow pick volumes from the foot to the top of a tall thing', () => {
    const { objects, step } = setup();
    objects.setObjects([thing({ objectId: 'pier_lantern', model: 'lantern' })]);
    step();
    const own = [...objects.pickCandidates()].filter(({ id }) => id === PICK_IDS.questObject.id(0));
    expect(own).toHaveLength(2);
    for (const { radius, height } of own) expect(Math.max(radius, height / 2)).toBeLessThan(0.7);
    const top = Math.max(...own.map(({ y, height }) => y + height));
    expect(top).toBeCloseTo(QUEST_SHAPE_LOOKS.lantern.height);
  });

  it('says what to do near by, with the key at hand, and nothing during the channel or a talk', () => {
    const { objects, step, plates, self } = setup();
    objects.setObjects([thing()]);
    step();
    expect(plates()).toHaveLength(1);
    const { element } = plates()[0]!;
    expect(element.textContent).toContain('Natrhej mateřídoušku');
    expect(element.className).not.toContain('--near');
    step(0.1, 'G');
    expect(element.className).toContain('quest-spot--near');
    objects.setActive('wild_thyme', self);
    step(0.1, 'G');
    expect(plates()).toEqual([]);
    objects.setActive(null, self);
    objects.setPlatesHidden(true);
    step(0.1, 'G');
    expect(plates()).toEqual([]);
  });

  it('falls back to the own look when a file fails and leaves nothing behind', async () => {
    const { scene, objects, step, meshes } = setup({ models: true });
    objects.setObjects([thing({ objectId: 'keepers_chest', model: 'chest' })]);
    step();
    expect(meshes()).toHaveLength(0);
    // The loading screen waits for them, but not for one far away.
    expect(objects.loadingNear(10, 10, 60)).toBe(2);
    expect(objects.loadingNear(10, 10, 5)).toBe(1);
    await vi.waitFor(() => expect(meshes()).toHaveLength(2));
    expect(objects.loadingNear(10, 10, 60)).toBe(0);
    objects.dispose();
    expect(scene.children).toEqual([]);
  });
});

describe('attachQuestWorld', () => {
  const setup = () => {
    const { store } = testStore();
    const self = { x: 58, z: 10 };
    const marks = new Map<string, string>();
    const objects = new QuestObjects(new Scene(), {
      registry: NO_FILES,
      models: false,
      reducedMotion: false,
    });
    const state = { free: true, walk: true };
    const host = {
      npcs: {
        ids: () => ['npc.reeve', 'npc.guard', 'npc.herbalist'],
        setMarker: (id: string, mark: string) =>
          void (mark === 'none' ? marks.delete(id) : marks.set(id, mark)),
      },
      questObjects: objects,
      setQuestSpot: vi.fn(),
      questKeyFree: () => state.free,
      setUsing: vi.fn(),
      setWantedMobs: vi.fn(),
      setBeacon: vi.fn(),
      callStones: vi.fn(),
      celebrate: vi.fn(),
      rig: { playVista: vi.fn(), endVista: vi.fn(), cancelVista: vi.fn(), vistaActive: true },
    };
    const sendUse = vi.fn((_: string) => true);
    const world: ReturnType<typeof attachQuestWorld> = attachQuestWorld(
      host as unknown as QuestWorldHost,
      {
        store,
        self: () => self,
        moveTo: vi.fn(() => {
          world.cancelIntent();
          return state.walk;
        }),
        sendUse,
      },
    );
    const step = () => {
      objects.update(0.3, performance.now(), flat, self, () => null);
      world.update(0.3);
    };
    return { store, self, marks, host, world, sendUse, step, state, objects };
  };
  const running = (points: number[] = []) =>
    logOf({
      active: [
        entry('quest.wolves', { stage: 1, counts: { c: points.length }, points: { c: points } }),
      ],
      done: ['quest.hello'],
    });

  it('does nothing without WebGL', () => {
    const { store } = testStore();
    const world = attachQuestWorld(null, {
      store,
      self: () => null,
      moveTo: () => false,
      sendUse: () => false,
    });
    expect(world.nearest()).toBeNull();
    expect(() => world.dispose()).not.toThrow();
  });

  it('follows the store: marks, wanted creatures, objects; a closed log changes nothing', () => {
    const { store, marks, host, step, world } = setup();
    store.applyLog(logOf());
    expect(marks.get('npc.reeve')).toBe('main');
    store.applyLog(running());
    store.tracking.add('quest.wolves');
    store.applyLog(running());
    expect(marks.get('npc.guard')).toBe('active');
    expect([...(host.setWantedMobs.mock.lastCall?.[0] as Set<string>)]).toEqual(['mob.wolf']);
    step();
    expect(world.nearest()?.objectId).toBe('shard');
    store.close();
    step();
    expect(marks.get('npc.guard')).toBe('active');
    expect(world.nearest()?.objectId).toBe('shard');
  });

  it('uses an object at hand at once, walks to a farther one and uses it on arrival', () => {
    const { store, self, sendUse, world, step } = setup();
    store.applyLog(running());
    step();
    const far = { objectId: 'shard', index: 2, x: 90, z: 10 };
    world.interact(far);
    expect(sendUse).not.toHaveBeenCalled();
    self.x = 88;
    step();
    expect(sendUse).toHaveBeenCalledExactlyOnceWith('shard');
    step();
    expect(sendUse).toHaveBeenCalledTimes(1);
  });

  it('forgets the walk for another own intent, a refused step or a key that is not free', () => {
    const { store, self, sendUse, world, step, state } = setup();
    store.applyLog(running());
    const far = { objectId: 'shard', index: 2, x: 90, z: 10 };
    world.interact(far);
    world.cancelIntent();
    self.x = 90;
    step();
    self.x = 58;
    state.walk = false;
    world.interact(far);
    self.x = 90;
    step();
    expect(sendUse).not.toHaveBeenCalled();
    state.free = false;
    expect(world.nearest()).toBeNull();
  });

  it('forgets a channel whose end got lost: with a new `self`, and by itself', () => {
    const { store, self, host, world, sendUse, step } = setup();
    const lost = () => {
      world.onUseState({ objectId: 'shard', castMs: 2000, remainingMs: 2000 });
      expect(world.nearest()).toBeNull();
    };
    const now = vi.spyOn(performance, 'now').mockReturnValue(1_000);
    store.applyLog(running());
    step();
    lost();
    world.reset();
    expect(host.setUsing).toHaveBeenLastCalledWith(false);
    expect(world.nearest()?.objectId).toBe('shard');
    world.interact({ objectId: 'shard', index: 0, ...self });
    expect(sendUse).toHaveBeenCalledTimes(1);
    lost();
    now.mockReturnValue(4_000);
    step();
    expect(world.nearest()).toBeNull();
    now.mockReturnValue(5_000);
    step();
    expect(world.nearest()?.objectId).toBe('shard');
    now.mockRestore();
  });

  it('plays the camera moment after the last point only', () => {
    const { store, host, world, step } = setup();
    const moments = QUEST_MOMENTS as Record<string, (typeof QUEST_MOMENTS)[string]>;
    moments.shard = { ...QUEST_MOMENTS.cauldron_heart! };
    const channel = (points: number[]) => {
      world.onUseState({ objectId: 'shard', castMs: 2000, remainingMs: 2000 });
      world.onUseState({ objectId: null, castMs: 0, remainingMs: 0, reason: 'done' });
      store.applyLog(running(points));
      step();
      step();
    };
    store.applyLog(running());
    channel([0]);
    expect(host.rig.playVista).not.toHaveBeenCalled();
    channel([0, 1]);
    expect(host.rig.playVista).toHaveBeenCalledTimes(1);
    expect(host.callStones).toHaveBeenCalledTimes(1);
    delete moments.shard;
  });

  it('cleans up', () => {
    const { store, marks, world, objects } = setup();
    store.applyLog(running());
    world.dispose();
    expect(marks.size).toBe(0);
    expect([...objects.pickCandidates()]).toEqual([]);
    store.applyLog(logOf());
    expect(marks.size).toBe(0);
  });
});

it('keeps every framing of a camera moment low enough to see the horizon', () => {
  for (const { views } of Object.values(QUEST_MOMENTS)) {
    expect(views.length).toBeGreaterThan(0);
    for (const { tiltDeg } of views) expect(tiltDeg).toBeLessThan(10);
  }
});
