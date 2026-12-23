/** M6: people layer, plates, workplaces and the glue for the app (no WebGL, fake document). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NpcGuideEntry } from '@ronnage/content-schema';
import { Scene, type Object3D } from 'three';
import { npcPickId } from '../npc/contracts';
import { installFakeDocument, type FakeElement } from '../ui/admin/test-dom';
import { MIN_PICK_RADIUS_M, pickHit } from '../util/targeting';
import type { AssetRegistry } from './assets/asset-registry';
import {
  clearNightLightsForTests,
  nightLightSources,
  registerNightLight,
} from './atmosphere/night-lights';
import type { NameplateRef } from './nameplate-declutter';
import { isShape, shapeParts } from './npc-kit-shapes';
import {
  blockedAt,
  freePieces,
  KIT_PIECES,
  kitAssetIds,
  kitPieces,
  piecePlace,
  stallGoods,
} from './npc-kits';
import { attachNpcWorld } from './npc-world';
import { LABEL_UNDER_HUD_CLASS } from './nameplate-declutter';
import {
  chooseFigures,
  LANTERN_PLACES,
  litByLamp,
  NpcFigures,
  npcLimits,
  stageHeading,
} from './npcs';
import { PASSING_ROOM_M, TALK_ROOM_M } from './npc-space';
import { DEFAULT_RENDER_QUALITY } from './render-quality';
import type { WorldView } from './world-view';

const person = (id: string, x: number, z: number, heading = 0): NpcGuideEntry => ({
  id: `npc.${id}`,
  nameKey: `npc.${id}.name`,
  role: 'weaponsmith',
  roleKey: `npc.${id}.role`,
  x,
  z,
  heading,
  look: {
    outfit: 'ranger',
    color: '#6c7889',
    legs: null,
    wear: [],
    appearance: {},
    weapon: null,
    offhand: null,
  },
  idle: 'stand',
  kit: 'none',
  sells: true,
});
const PEOPLE = [person('radim', 10, 10), person('bozena', 14, 10), person('jarmil', 300, 10)];
const LOW = { ...DEFAULT_RENDER_QUALITY, models: false };
const NO_FILES: AssetRegistry = {
  model: () => Promise.reject(new Error('none')),
  peekModel: () => null,
  texture: () => Promise.reject(new Error('none')),
  prefetch() {},
  dispose() {},
};
const flat = () => 0;

describe('people of the world', () => {
  let scene: Scene;
  let people: NpcFigures;
  const plateOf = (id: string) => scene.getObjectByName(`npc-plate:npc.${id}`) as Object3D;
  const text = (id: string) => (plateOf(id) as unknown as { element: FakeElement }).element;
  const shown = () => {
    const out: NameplateRef[] = [];
    people.collectPlates(out);
    return out.map(({ id }) => id);
  };
  const step = (self: { x: number; z: number } | null, dtS = 0.3) =>
    people.update(dtS, 0, flat, self ?? { x: 10, z: 10 }, self);

  beforeEach(() => {
    installFakeDocument();
    scene = new Scene();
    people = new NpcFigures(
      scene,
      (key, params) => `${key}${params ? JSON.stringify(params) : ''}`,
      {
        registry: NO_FILES,
        catalog: null,
        quality: LOW,
        promptRangeM: 5,
      },
    );
    people.setPeople(PEOPLE);
  });
  afterEach(() => {
    people.clear();
    delete (globalThis as { document?: unknown }).document;
  });

  it('limits the figures by the preset and keeps a shown one a little longer', () => {
    expect(npcLimits(LOW)).toEqual({ count: 6, distanceM: 40 });
    expect(npcLimits({ models: true, maxAnimatedFigures: 24 })).toEqual({
      count: 8,
      distanceM: 60,
    });
    expect(npcLimits(DEFAULT_RENDER_QUALITY)).toEqual({ count: 12, distanceM: 80 });
    const limits = { count: 2, distanceM: 40 };
    expect(chooseFigures([50, 5, 39, 1], () => false, limits)).toEqual([3, 1]);
    expect(chooseFigures([50, 41, 56], () => true, limits)).toEqual([1, 0]);
  });

  it('gives near people a figure and a pick volume and drops far ones', () => {
    step({ x: 10, z: 12 });
    expect([...people.pickCandidates()].map(({ id }) => id)).toEqual([npcPickId(0), npcPickId(1)]);
    expect(people.stats().figures).toBe(2);
    step({ x: 300, z: 12 });
    expect([...people.pickCandidates()].map(({ id }) => id)).toEqual([npcPickId(2)]);
  });

  it('keeps the loading screen up until near bodies and workplaces are there or have failed', async () => {
    const files = Promise.withResolvers<never>();
    const slow = new NpcFigures(scene, (key) => key, {
      registry: { ...NO_FILES, model: () => files.promise },
      catalog: null,
      quality: DEFAULT_RENDER_QUALITY,
      promptRangeM: 5,
    });
    slow.setPeople([{ ...person('radim', 10, 10), kit: 'smithy' }, person('jarmil', 300, 10)]);
    const at = { x: 10, z: 12 };
    expect(slow.loadingNear(10, 12, 60)).toBe(2);
    slow.update(0.1, 0, flat, at, at);
    expect(slow.loadingNear(10, 12, 60)).toBe(1);
    files.reject(new Error('offline'));
    await vi.waitFor(() => expect(slow.loadingNear(10, 12, 60)).toBe(0));
    slow.clear();
  });

  it('knows the people of the place in the very frame of a jump (M4.15 veil)', () => {
    const files = Promise.withResolvers<never>();
    const slow = new NpcFigures(scene, (key) => key, {
      registry: { ...NO_FILES, model: () => files.promise },
      catalog: null,
      quality: DEFAULT_RENDER_QUALITY,
      promptRangeM: 5,
    });
    slow.setPeople([{ ...person('radim', 10, 10), kit: 'smithy' }, person('jarmil', 300, 10)]);
    slow.update(0.016, 0, flat, { x: 150, z: 200 }, null);
    expect(slow.stats().figures).toBe(0);
    slow.update(0.016, 16, flat, { x: 10, z: 12 }, null);
    expect(slow.loadingNear(10, 12, 60)).toBe(1);
    slow.clear();
  });

  it('a plate that is faded under the HUD takes no click', () => {
    step({ x: 10, z: 12 });
    const element = text('radim') as FakeElement & Partial<HTMLElement>;
    Object.assign(element, {
      isConnected: true,
      getBoundingClientRect: () => ({ left: 0, right: 100, top: 0, bottom: 30 }),
    });
    expect(people.plateAt(50, 10)).toBe('npc.radim');
    element.classList.add(LABEL_UNDER_HUD_CLASS);
    expect(people.plateAt(50, 10)).toBeNull();
  });

  it('lets a nearer mob win the click (hit order of WorldView.pick)', () => {
    step({ x: 10, z: 12 });
    const mob = { id: 7, x: 10, y: 0, z: 12, radius: MIN_PICK_RADIUS_M, height: 1 };
    const ray = [
      { x: 10, y: 1, z: 20 },
      { x: 0, y: -0.02, z: -1 },
    ] as const;
    expect(pickHit(...ray, [...people.pickCandidates(), mob])?.id).toBe(7);
    expect(pickHit(...ray, people.pickCandidates())?.id).toBe(npcPickId(0));
  });

  it('finds the nearest person, ties by content order', () => {
    expect(people.nearest(12, 10, 5)).toBe('npc.radim');
    expect(people.nearest(12.1, 10, 5)).toBe('npc.bozena');
    expect(people.nearest(100, 10, 5)).toBeNull();
    expect(people.positionOf('npc.bozena')).toEqual({ x: 14, z: 10 });
    expect(people.positionOf('npc.nobody')).toBeNull();
    expect([people.idAt(1), people.idAt(9), people.idAt(null)]).toEqual(['npc.bozena', null, null]);
    expect(people.pickIdOf('npc.jarmil')).toBe(npcPickId(2));
  });

  it('shows plates within 40 m of the own character, none while a window is open', () => {
    step(null);
    expect(shown()).toEqual([]);
    step({ x: 10, z: 12 });
    expect(shown()).toEqual([npcPickId(0), npcPickId(1)]);
    people.setPlatesHidden(true);
    step({ x: 10, z: 12 });
    expect(shown()).toEqual([]);
  });

  it('hangs the prompt on the nearest person in reach only and follows the key', () => {
    let key: string | null = 'G';
    people.setGate({ enabled: () => true, promptKey: () => key });
    const prompt = (id: string) => {
      const head = text(id).children[0] as FakeElement;
      return head.hidden ? null : head.textContent;
    };
    step({ x: 11, z: 10 });
    expect([prompt('radim'), prompt('bozena')]).toEqual(['Gui.npc.prompt', null]);
    step({ x: 13.5, z: 10 });
    expect([prompt('radim'), prompt('bozena')]).toEqual([null, 'Gui.npc.prompt']);
    key = 'P';
    step({ x: 13.5, z: 10 });
    expect(prompt('bozena')).toBe('Pui.npc.prompt');
    key = null;
    step({ x: 13.5, z: 10 });
    expect(prompt('bozena')).toBeNull();
    key = 'G';
    step({ x: 30, z: 10 });
    expect([prompt('radim'), prompt('bozena')]).toEqual([null, null]);
  });

  it('writes where the character walks on the plate and takes it back', () => {
    people.setWalkingTo('npc.radim');
    expect(text('radim').textContent).toContain('ui.npc.walking{"name":"npc.radim.name"}');
    people.setWalkingTo('npc.bozena');
    expect(text('radim').textContent).not.toContain('walking');
    people.leave();
    expect(text('bozena').textContent).not.toContain('walking');
  });

  it('keeps the chest in the picture, whatever side the player stands on', () => {
    const deg = (angle: number) => (angle * Math.PI) / 180;
    const at = (wanted: number, now: number, home?: number) =>
      (stageHeading(deg(wanted), deg(45), deg(now), home === undefined ? undefined : deg(home)) *
        180) /
      Math.PI;
    expect(at(90, 0)).toBeCloseTo(90);
    expect(at(-60, 0)).toBeCloseTo(-7);
    expect(at(150, 0)).toBeCloseTo(97);
    // Right behind the person the present side decides, so a swaying camera does not flip it.
    expect(at(-134, -10)).toBeCloseTo(-7);
    expect(at(-136, -10)).toBeCloseTo(-7);
    expect(at(-134, 100)).toBeCloseTo(97);
    // Somebody whose home already looks away only does not turn farther.
    expect(at(-60, -40, -40)).toBeCloseTo(-40);
  });

  it('turns to whom it talks to and home again', () => {
    const heading = () => scene.getObjectByName('npc.radim')!.rotation.y;
    step({ x: 18, z: 10 });
    expect(heading()).toBeCloseTo(0);
    // From 7 m on the shoulders turn a bit, the head does the rest.
    for (let i = 0; i < 20; i += 1) step({ x: 16.5, z: 10 }, 0.05);
    expect(heading()).toBeCloseTo((35 * Math.PI) / 180, 2);
    for (let i = 0; i < 20; i += 1) step({ x: 13, z: 10 }, 0.05);
    expect(heading()).toBeCloseTo((35 * Math.PI) / 180, 2);
    people.setTalking('npc.radim', true);
    for (let i = 0; i < 20; i += 1) step({ x: 13, z: 10 }, 0.05);
    expect(heading()).toBeCloseTo(Math.PI / 2, 2);
    people.setTalking('npc.radim', false);
    for (let i = 0; i < 20; i += 1) step({ x: 18, z: 10 }, 0.05);
    expect(heading()).toBeCloseTo(0, 2);
    people.face('npc.radim', { x: 7, z: 10 });
    for (let i = 0; i < 20; i += 1) step({ x: 13, z: 10 }, 0.05);
    expect(heading()).toBeCloseTo(-Math.PI / 2, 2);
  });

  it('makes room for a player who stands in it, more in a conversation, and goes home again (M6.3)', () => {
    const self = { x: 10.2, z: 10 };
    const apart = () => {
      const at = people.positionOf('npc.radim')!;
      return Math.hypot(at.x - self.x, at.z - self.z);
    };
    for (let i = 0; i < 40; i += 1) step(self, 0.05);
    expect(apart()).toBeCloseTo(PASSING_ROOM_M, 1);
    people.setTalking('npc.radim', true);
    for (let i = 0; i < 40; i += 1) step(self, 0.05);
    expect(apart()).toBeCloseTo(TALK_ROOM_M, 1);
    people.setTalking('npc.radim', false);
    for (let i = 0; i < 60; i += 1) step({ x: 13, z: 10 }, 0.05);
    expect(people.positionOf('npc.radim')).toEqual({ x: 10, z: 10 });
  });

  it('accepts the marks of M6.1 and unknown ids without doing anything', () => {
    expect(() => {
      people.setMarker('npc.radim', 'main');
      people.setMarker('npc.nobody', 'none');
      people.gesture('npc.nobody', 'yes');
      people.setTalking('npc.nobody', true);
      people.setHovered('npc.nobody');
    }).not.toThrow();
  });

  it('draws a quest mark, alone beyond the reach of the plates (M6.1)', () => {
    people.setMarker('npc.jarmil', 'ready');
    people.setMarker('npc.radim', 'main');
    const far = () => text('jarmil').className.includes('npc-plate--far');
    step({ x: 250, z: 10 });
    expect(shown()).toEqual([npcPickId(2)]);
    expect(far()).toBe(true);
    step({ x: 235, z: 10 });
    expect(shown()).toEqual([]);
    step({ x: 280, z: 10 });
    expect(far()).toBe(false);
    people.setMarker('npc.jarmil', 'none');
    step({ x: 250, z: 10 });
    expect(shown()).toEqual([]);
  });

  it('keeps the marks of people that come later (M6.1)', () => {
    people.setMarker('npc.radim', 'side');
    people.setPeople([...PEOPLE]);
    step({ x: 60, z: 10 });
    expect(shown()).toEqual([npcPickId(0)]);
  });

  it('leaves nothing in the scene', () => {
    step({ x: 10, z: 12 });
    people.clear();
    expect(scene.children).toEqual([]);
  });

  describe('attachNpcWorld', () => {
    const setup = (
      options: { drop?: boolean; window?: boolean; enabled?: boolean; object?: boolean } = {},
    ) => {
      const state = { drop: false, window: false, enabled: true, object: false, ...options };
      const at = { x: 11, z: 10, heading: 0 };
      const talk = vi.fn();
      const pickup = vi.fn();
      const world = attachNpcWorld({
        world: {
          npcs: people,
          selfPose: () => at,
          ownDropNear: () => state.drop,
          questObjectAtHand: () => state.object,
          setNpcGate: (gate) => people.setGate(gate),
          setTalk: () => undefined,
        } satisfies Pick<
          WorldView,
          'npcs' | 'selfPose' | 'ownDropNear' | 'questObjectAtHand' | 'setNpcGate' | 'setTalk'
        >,
        enabled: () => state.enabled,
        windowOpen: () => state.window,
        talk,
        pickup,
        pickupKey: () => 'G',
      });
      return { world, talk, pickup, at, state };
    };

    it('G: something else between a person and the plain pickup (a quest object in sight)', () => {
      const { world, talk, pickup, at } = setup();
      const otherwise = vi.fn(() => true);
      world.pickupOrTalk(otherwise);
      expect(talk).toHaveBeenCalledTimes(1);
      expect(otherwise).not.toHaveBeenCalled();
      at.x = 100;
      world.pickupOrTalk(otherwise);
      expect(otherwise).toHaveBeenCalledTimes(1);
      expect(pickup).not.toHaveBeenCalled();
      otherwise.mockReturnValue(false);
      world.pickupOrTalk(otherwise);
      expect(pickup).toHaveBeenCalledTimes(1);
    });

    it('classifies and talks to people only', () => {
      const { world, talk } = setup();
      expect(world.classify(npcPickId(1))).toEqual({ id: npcPickId(1), kind: 'npc', dead: false });
      expect([5, -1, npcPickId(99)].map((id) => world.classify(id))).toEqual([null, null, null]);
      expect(world.interact(npcPickId(1))).toBe(true);
      expect(world.interact(5)).toBe(false);
      expect(talk.mock.calls).toEqual([['npc.bozena']]);
    });

    it('G: own drop, then person, then a drop farther away', () => {
      const { world, talk, pickup, at, state } = setup({ drop: true });
      world.pickupOrTalk();
      expect(pickup).toHaveBeenCalledTimes(1);
      state.drop = false;
      world.pickupOrTalk();
      expect(talk).toHaveBeenLastCalledWith('npc.radim');
      state.window = true;
      world.pickupOrTalk();
      expect(pickup).toHaveBeenCalledTimes(2);
      state.window = false;
      at.x = 100;
      world.pickupOrTalk();
      expect(pickup).toHaveBeenCalledTimes(3);
      expect(talk).toHaveBeenCalledTimes(1);
    });

    it('shows no talk pill while the key uses a quest object (M6.1)', () => {
      const { at } = setup({ object: true });
      step(at);
      expect(text('radim').textContent).not.toContain('G');
      const { at: free } = setup();
      step(free);
      expect(text('radim').textContent).toContain('G');
    });

    it('hides the plates for the time of a conversation', () => {
      const { world, at } = setup();
      world.conversation('npc.radim');
      step(at);
      expect(shown()).toEqual([]);
      world.conversation('npc.bozena');
      step(at);
      expect(shown()).toEqual([]);
      world.reset();
      step(at);
      expect(shown()).toHaveLength(2);
    });

    it('answers "nobody" without WebGL', () => {
      const pickup = vi.fn();
      const world = attachNpcWorld({
        world: null,
        enabled: () => true,
        windowOpen: () => false,
        talk: vi.fn(),
        pickup,
        pickupKey: () => 'G',
      });
      expect(world.classify(npcPickId(0))).toBeNull();
      world.conversation('npc.radim');
      world.pickupOrTalk();
      expect(pickup).toHaveBeenCalled();
    });
  });
});

describe('lanterns of the people (M6.3)', () => {
  const at = { x: 10, z: 12 };
  const posts = (blocked?: (x: number, z: number) => boolean) => {
    installFakeDocument();
    const scene = new Scene();
    const people = new NpcFigures(scene, (key) => key, {
      registry: NO_FILES,
      catalog: null,
      quality: DEFAULT_RENDER_QUALITY,
      promptRangeM: 5,
    });
    people.setPeople([person('radim', 10, 10)]);
    if (blocked) {
      // 1 m cells, 32 × 32.
      const cells = Uint8Array.from({ length: 32 * 32 }, (_, i) =>
        blocked((i % 32) + 0.5, Math.floor(i / 32) + 0.5) ? 1 : 0,
      );
      people.setCollisionGrid({ cols: 32, rows: 32, cellSize: 1, blocked: cells });
    }
    people.update(0.3, 0, flat, at, at);
    people.update(0.3, 0, flat, at, at);
    const found: Object3D[] = [];
    scene.traverse((node) => {
      if (node.name === 'person-lantern') found.push(node);
    });
    const places = found.map(({ position }) => ({ x: position.x, z: position.z }));
    return { places, clear: () => people.clear() };
  };
  afterEach(() => {
    clearNightLightsForTests();
    delete (globalThis as { document?: unknown }).document;
  });

  it('stand beside the person and a little behind, never before it, and go with it', () => {
    for (const { x, z } of LANTERN_PLACES) {
      expect(Math.abs(x)).toBeGreaterThanOrEqual(1.2);
      expect(z).toBeLessThan(0);
      expect(Math.hypot(x, z)).toBeLessThan(1.7);
    }
    const { places, clear } = posts();
    expect(places).toHaveLength(1);
    expect(places[0]!.z).toBeLessThan(10);
    expect([...nightLightSources()].every(({ intensity }) => intensity < 3)).toBe(true);
    clear();
    expect(nightLightSources().size).toBe(0);
  });

  it('take the first free place, and none is better than one in a wall', () => {
    const west = posts((x) => x < 9.5);
    expect(west.places[0]!.x).toBeGreaterThan(10);
    west.clear();
    const none = posts((x, z) => Math.hypot(x - 10, z - 10) > 0.8);
    expect(none.places).toEqual([]);
    none.clear();
  });

  it('are left out where a lamp of the street lights the person', () => {
    registerNightLight(13, 3, 12, 0xffffff, 9);
    expect(litByLamp({ x: 10, z: 10 })).toBe(true);
    expect(litByLamp({ x: 30, z: 10 })).toBe(false);
    const { places, clear } = posts();
    expect(places).toEqual([]);
    clear();
  });
});

describe('workplaces of the people', () => {
  it('places pieces relative to the home heading', () => {
    expect(piecePlace({ x: 10, z: 10, heading: 0 }, { x: 1, z: -2 })).toEqual({ x: 11, z: 8 });
    const turned = piecePlace({ x: 10, z: 10, heading: Math.PI / 2 }, { x: 1, z: -2 });
    expect(turned.x).toBeCloseTo(8);
    expect(turned.z).toBeCloseTo(9);
  });

  it('leaves the front of the person free', () => {
    for (const [kit, pieces] of Object.entries(KIT_PIECES)) {
      for (const { x, z } of pieces) {
        expect(Math.hypot(x, z), kit).toBeLessThanOrEqual(1.8);
        // Nobody has to reach over the anvil to talk.
        expect(z <= 0 && (z <= -0.8 || Math.abs(x) >= 1), `${kit} ${x} ${z}`).toBe(true);
      }
    }
    expect(kitAssetIds('none')).toEqual([]);
    expect(kitAssetIds('herbs')).toEqual([
      'asset.kit_workbench',
      'asset.kit_cauldron',
      'asset.kit_bag',
    ]);
    expect(kitAssetIds('inn').filter((id) => id === 'asset.kit_mug')).toHaveLength(1);
  });

  it('has a drawing for every shape, light enough for the budget', () => {
    const shapes = Object.values(KIT_PIECES).flatMap((pieces) =>
      pieces.map(({ asset }) => asset).filter(isShape),
    );
    expect(shapes).toContain('shape:bottle_red');
    for (const shape of [...new Set(shapes)]) {
      const [part] = shapeParts(shape);
      expect(part, shape).toBeDefined();
      part!.geometry.computeBoundingBox();
      expect(part!.geometry.boundingBox!.min.y, shape).toBeGreaterThan(-0.05);
      expect(part!.geometry.getAttribute('position').count / 3, shape).toBeLessThan(260);
    }
    expect(shapeParts('shape:nothing')).toEqual([]);
  });

  it('a market stall carries the goods of the tradesman beside it, else fruit', () => {
    const people = [
      { x: 51.5, z: 144.5, role: 'weaponsmith' as const },
      { x: 59.5, z: 146.5, role: 'armourer' as const },
      { x: 70, z: 145, role: 'trader' as const },
    ];
    expect(stallGoods(people, 48, 146)).toBe('shape:ingots');
    expect(stallGoods(people, 56, 148)).toBe('shape:leather');
    expect(stallGoods(people, 70, 147)).toBeNull();
  });

  it('keeps the side towards the camera free, whichever it is', () => {
    for (const kit of Object.keys(KIT_PIECES) as (keyof typeof KIT_PIECES)[]) {
      const tall = (mirrored: boolean) =>
        kitPieces(kit, mirrored).filter(({ asset, z }) => asset !== 'asset.kit_bag' && z > -0.8);
      // Drawn for a camera on the right-hand side (−x), mirrored for one on the left.
      for (const { asset, x } of tall(false)) expect(x, `${kit} ${asset}`).toBeGreaterThan(0);
      for (const { asset, x } of tall(true)) expect(x, `${kit} ${asset}`).toBeLessThan(0);
    }
  });

  it('skips blocked ground; what lay on a missing table goes with it', () => {
    const place = { x: 0, z: 0, heading: 0 };
    expect(freePieces(KIT_PIECES.inn, place, () => false)).toHaveLength(KIT_PIECES.inn.length);
    const left = freePieces(KIT_PIECES.inn, place, (x) => x < 0);
    expect(left.map(({ asset }) => asset)).toEqual(['asset.kit_barrel_holder']);
    const grid = { cols: 2, rows: 2, cellSize: 0.5, blocked: Uint8Array.from([0, 1, 0, 0]) };
    const blocked = blockedAt(grid);
    expect([blocked(0.1, 0.1), blocked(0.6, 0.1), blocked(5, 0), blocked(-1, 0)]).toEqual([
      false,
      true,
      true,
      true,
    ]);
    expect(blockedAt(null)(3, 3)).toBe(false);
  });
});
