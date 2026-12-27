/** M6: people layer, plates, workplaces and the glue for the app (no WebGL, fake document). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NpcGuideEntry } from '@ronnage/content-schema';
import { followStories } from '../npc/presence';
import type { WalkerPlace } from '../npc/walkers';
import { Object3D, Scene, Vector3 } from 'three';
import { find, installFakeDocument, type FakeElement } from '../ui/admin/test-dom';
import { MIN_PICK_RADIUS_M, pickHit } from '../util/targeting';
import type { AssetRegistry } from './assets/asset-registry';
import {
  clearNightLightsForTests,
  nightLightSources,
  registerNightLight,
} from './atmosphere/night-lights';
import { PersonFigure } from './figures/npc-figure';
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
import { LABEL_NO_ROOM_CLASS, LABEL_UNDER_HUD_CLASS } from './nameplate-declutter';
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
import { PICK_IDS } from './pick-ids';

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
  atlas: () => Promise.reject(new Error('none')),
  peekAtlas: () => null,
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
      count: 10,
      distanceM: 60,
    });
    expect(npcLimits(DEFAULT_RENDER_QUALITY)).toEqual({ count: 12, distanceM: 80 });
    const limits = { count: 2, distanceM: 40 };
    expect(chooseFigures([50, 5, 39, 1], () => false, limits)).toEqual([3, 1]);
    expect(chooseFigures([50, 41, 56], () => true, limits)).toEqual([1, 0]);
  });

  it('shows whoever has a condition only where the own stories have put him, under one id (P4)', () => {
    const done = new Set<string>();
    const kaspar = (x: number, when: NpcGuideEntry['when'] & object) => ({
      ...person('kaspar', x, 10),
      when,
    });
    const rows = [
      person('alois', 10, 10),
      kaspar(12, { quest_open: 'quest.word' }),
      kaspar(16, { quest_done: 'quest.row' }),
    ];
    const stop = followStories(rows, { isDone: (id) => done.has(id) });
    people.setPeople(rows);
    people.setMarker('npc.kaspar', 'main');
    const self = { x: 12, z: 11 };
    const picked = () => [...people.pickCandidates()].map(({ id }) => id);
    step(self);
    expect(people.ids()).toEqual(['npc.alois', 'npc.kaspar']);
    expect(picked()).toEqual([PICK_IDS.person.id(0), PICK_IDS.person.id(1)]);
    expect(people.positionOf('npc.kaspar')).toEqual({ x: 12, z: 10 });
    expect(people.idAt(2)).toBeNull();
    // He is nowhere: no figure, no plate, nobody to talk to.
    done.add('quest.word');
    expect(people.nearest(12, 10, 1)).toBeNull();
    step(self);
    expect(picked()).toEqual([PICK_IDS.person.id(0)]);
    expect(people.pickIdOf('npc.kaspar')).toBeNull();
    expect(people.idAt(1)).toBeNull();
    expect(shown()).toEqual([PICK_IDS.person.id(0)]);
    // And beside Alois, with the mark somebody gave him meanwhile.
    done.add('quest.row');
    step(self);
    expect(people.positionOf('npc.kaspar')).toEqual({ x: 16, z: 10 });
    expect(people.pickIdOf('npc.kaspar')).toBe(PICK_IDS.person.id(2));
    expect(people.nearest(16, 10, 1)).toBe('npc.kaspar');
    // A closed log (another room, no answer) has finished nothing.
    done.clear();
    expect(people.positionOf('npc.kaspar')).toEqual({ x: 12, z: 10 });
    stop();
  });

  it('gives near people a figure and a pick volume and drops far ones', () => {
    step({ x: 10, z: 12 });
    expect([...people.pickCandidates()].map(({ id }) => id)).toEqual([
      PICK_IDS.person.id(0),
      PICK_IDS.person.id(1),
    ]);
    expect(people.stats().figures).toBe(2);
    step({ x: 300, z: 12 });
    expect([...people.pickCandidates()].map(({ id }) => id)).toEqual([PICK_IDS.person.id(2)]);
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

  it('a plate that is not drawn, under the HUD or without room, takes no click', () => {
    step({ x: 10, z: 12 });
    const element = text('radim') as FakeElement & Partial<HTMLElement>;
    Object.assign(element, {
      isConnected: true,
      getBoundingClientRect: () => ({ left: 0, right: 100, top: 0, bottom: 30 }),
    });
    expect(people.plateAt(50, 10)).toBe('npc.radim');
    for (const gone of [LABEL_UNDER_HUD_CLASS, LABEL_NO_ROOM_CLASS]) {
      element.classList.add(gone);
      expect(people.plateAt(50, 10)).toBeNull();
      element.classList.remove(gone);
    }
    expect(people.plateAt(50, 10)).toBe('npc.radim');
  });

  it('lets a nearer mob win the click (hit order of WorldView.pick)', () => {
    step({ x: 10, z: 12 });
    const mob = { id: 7, x: 10, y: 0, z: 12, radius: MIN_PICK_RADIUS_M, height: 1 };
    const ray = [
      { x: 10, y: 1, z: 20 },
      { x: 0, y: -0.02, z: -1 },
    ] as const;
    expect(pickHit(...ray, [...people.pickCandidates(), mob])?.id).toBe(7);
    expect(pickHit(...ray, people.pickCandidates())?.id).toBe(PICK_IDS.person.id(0));
  });

  it('finds the nearest person, ties by content order', () => {
    expect(people.nearest(12, 10, 5)).toBe('npc.radim');
    expect(people.nearest(12.1, 10, 5)).toBe('npc.bozena');
    expect(people.nearest(100, 10, 5)).toBeNull();
    expect(people.positionOf('npc.bozena')).toEqual({ x: 14, z: 10 });
    expect(people.positionOf('npc.nobody')).toBeNull();
    expect([people.idAt(1), people.idAt(9), people.idAt(null)]).toEqual(['npc.bozena', null, null]);
    expect(people.pickIdOf('npc.jarmil')).toBe(PICK_IDS.person.id(2));
  });

  it('shows plates within 40 m of the own character, none while a window is open', () => {
    step(null);
    expect(shown()).toEqual([]);
    step({ x: 10, z: 12 });
    expect(shown()).toEqual([PICK_IDS.person.id(0), PICK_IDS.person.id(1)]);
    people.setPlatesHidden(true);
    step({ x: 10, z: 12 });
    expect(shown()).toEqual([]);
  });

  it('says something over the name for a while, as a part of the plate that is no button', () => {
    const at = (nowMs: number) =>
      people.update(0.3, nowMs, flat, { x: 10, z: 10 }, { x: 10, z: 12 });
    const words = () => text('radim').querySelector('.npc-plate__words')?.textContent ?? null;
    const plate = () => {
      const out: NameplateRef[] = [];
      people.collectPlates(out);
      return out.find(({ id }) => id === PICK_IDS.person.id(0))!;
    };
    at(1000);
    const key = plate().sizeKey!;
    people.say('npc.radim', 'Všechno v pořádku.', 4);
    people.say('npc.nobody', 'Haló?', 4);
    expect(words()).toBe('Všechno v pořádku.');
    // The layout measures the plate again and lets somebody who speaks go first.
    expect(plate().sizeKey).toBeGreaterThan(key);
    expect(plate().slide!.speaks).toBe(true);
    at(4900);
    expect(words()).not.toBeNull();
    at(5600);
    expect(words()).toBeNull();
    expect(plate().slide!.speaks).toBe(false);
    // A talk hides the plate, and the words do not come back with it.
    people.say('npc.radim', 'Znovu.', 4);
    people.setPlatesHidden(true);
    at(5700);
    people.setPlatesHidden(false);
    at(5800);
    expect(words()).toBeNull();
  });

  it('nobody jokes with somebody who is on his way to talk to him, or where it cannot be read', () => {
    step({ x: 10, z: 12 });
    Object.assign(text('radim'), { isConnected: true });
    expect(people.maySay('npc.radim')).toBe(true);
    people.setWalkingTo('npc.radim');
    expect(people.maySay('npc.radim')).toBe(false);
    people.setWalkingTo(null);
    text('radim').classList.add(LABEL_UNDER_HUD_CLASS);
    expect(people.maySay('npc.radim')).toBe(false);
    expect([people.maySay('npc.jarmil'), people.maySay('npc.nobody')]).toEqual([false, false]);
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

  it('whoever teaches has a sign of their own, but a quest speaks first (R3)', () => {
    const mark = () =>
      find(text('jarmil'), (node) => node.className.startsWith('npc-mark')).className;
    people.setTeaches('npc.jarmil', true);
    people.setTeaches('npc.nobody', true);
    step({ x: 250, z: 10 });
    expect(shown()).toEqual([PICK_IDS.person.id(2)]);
    expect(mark()).toContain('npc-mark--lesson');
    people.setMarker('npc.jarmil', 'side');
    expect(mark()).toContain('npc-mark--side');
    people.setMarker('npc.jarmil', 'none');
    expect(mark()).toContain('npc-mark--lesson');
    people.setTeaches('npc.jarmil', false);
    step({ x: 250, z: 10 });
    expect(shown()).toEqual([]);
  });

  it('draws a quest mark, alone beyond the reach of the plates (M6.1)', () => {
    people.setMarker('npc.jarmil', 'ready');
    people.setMarker('npc.radim', 'main');
    const far = () => text('jarmil').className.includes('npc-plate--far');
    step({ x: 250, z: 10 });
    expect(shown()).toEqual([PICK_IDS.person.id(2)]);
    expect(far()).toBe(true);
    step({ x: 235, z: 10 });
    expect(shown()).toEqual([]);
    step({ x: 280, z: 10 });
    expect(far()).toBe(false);
    people.setMarker('npc.jarmil', 'none');
    step({ x: 250, z: 10 });
    expect(shown()).toEqual([]);
  });

  it('no mark shines through the rock from far below (R2.4)', () => {
    people.setMarker('npc.radim', 'side');
    const self = { x: 10, z: 65 };
    step(self);
    expect(shown()).toEqual([PICK_IDS.person.id(0)]);
    people.update(0.016, 0, (_, z) => (z > 30 ? 40 : 0), self, self);
    expect(shown()).toEqual([]);
  });

  it('keeps the marks of people that come later (M6.1)', () => {
    people.setMarker('npc.radim', 'side');
    people.setPeople([...PEOPLE]);
    step({ x: 60, z: 10 });
    expect(shown()).toEqual([PICK_IDS.person.id(0)]);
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
        pickupKey: () => 'G',
      });
      return { world, at, state };
    };

    it('knows the people behind the pick ids, and only them', () => {
      const { world } = setup();
      expect(world.personOf(PICK_IDS.person.id(1))).toBe('npc.bozena');
      expect([5, -1, PICK_IDS.person.id(99)].map((id) => world.personOf(id))).toEqual([
        null,
        null,
        null,
      ]);
    });

    it('G: an own drop, a window or a quest object keeps the key from the person at hand', () => {
      const { world, at, state } = setup();
      expect(world.atHand()).toBe('npc.radim');
      for (const nearer of ['drop', 'window', 'object'] as const) {
        state[nearer] = true;
        expect(world.atHand()).toBeNull();
        state[nearer] = false;
      }
      state.enabled = false;
      expect(world.atHand()).toBeNull();
      state.enabled = true;
      at.x = 100;
      expect(world.atHand()).toBeNull();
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
      const world = attachNpcWorld({
        world: null,
        enabled: () => true,
        windowOpen: () => false,
        pickupKey: () => 'G',
      });
      expect(world.personOf(PICK_IDS.person.id(0))).toBeNull();
      world.conversation('npc.radim');
      expect(world.atHand()).toBeNull();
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

describe('people who walk (M6.5)', () => {
  const walk = {
    ...{ plan: {} as never, nameKey: 'route.carter', stopKeys: {} },
    companion: { kind: 'animal' as const, model: 'donkey' as const, behindM: 2 },
  };
  const carter: NpcGuideEntry = { ...person('carter', 100, 100), walk };
  let scene: Scene;
  let people: NpcFigures;
  let place: WalkerPlace;
  let behind: { x: number; z: number; heading: number; moving: boolean };
  const source = {
    placeOf: (id: string) => (id === carter.id ? place : null),
    companionOf: () => behind,
  };
  const self = { x: 12, z: 6 };
  const step = (dtS = 0.02, at: { x: number; z: number } | null = self) =>
    people.update(dtS, 0, flat, at ?? self, at);
  const drawn = () => scene.getObjectByName(carter.id)!;
  const beast = () => scene.getObjectByName(`companion:${carter.id}`);
  const go = (x: number, z = 10, over: Partial<WalkerPlace> = {}) => {
    place = { x, z, heading: Math.PI / 2, moving: true, to: 'inn', ...over };
    behind = { x: x - 2, z, heading: Math.PI / 2, moving: place.moving };
  };

  beforeEach(() => {
    installFakeDocument();
    scene = new Scene();
    people = new NpcFigures(scene, (key) => key, {
      ...{ registry: NO_FILES, catalog: null, quality: LOW, promptRangeM: 5 },
    });
    people.setPeople([person('radim', 10, 14), carter]);
    people.setWalkers(source);
    go(10);
    step();
  });
  afterEach(() => {
    people.clear();
    clearNightLightsForTests();
    delete (globalThis as { document?: unknown }).document;
  });

  it('everything asks for the place of this moment: figure, plate, click, key', () => {
    expect(people.stats().figures).toBe(3);
    for (let i = 1; i <= 50; i++) {
      go(10 + i * 0.03);
      step();
    }
    expect(drawn().position).toMatchObject({ x: 11.5, z: 10 });
    expect(scene.getObjectByName(`npc-plate:${carter.id}`)!.position.x).toBe(11.5);
    expect(people.positionOf(carter.id)).toEqual({ x: 11.5, z: 10 });
    const volume = [...people.pickCandidates()].find(({ id }) => id === PICK_IDS.person.id(1));
    expect(volume).toMatchObject({ x: 11.5, z: 10 });
    expect(people.nearest(12, 8, 5)).toBe(carter.id);
    expect(people.nearest(100, 100, 5)).toBeNull();
    // Without the feature she stays where she was last.
    people.setWalkers(null);
    step();
    expect(drawn().position.x).toBe(11.5);
  });

  it('looks along the road while she walks and turns to the player when she stands', () => {
    step(1);
    expect(drawn().rotation.y).toBeCloseTo(Math.PI / 2, 3);
    go(10, 10, { moving: false });
    people.setTalking(carter.id, true);
    for (let i = 0; i < 10; i++) step(0.2);
    expect(Math.abs(drawn().rotation.y - Math.PI / 2)).toBeGreaterThan(0.1);
  });

  it('goes round a player on the road and comes back to its middle', () => {
    const rock = { x: 14, z: 10 };
    let nearest = Infinity;
    for (let i = 0; i <= 270; i++) {
      go(10 + i * 0.03);
      step(0.02, rock);
      const { x, z } = drawn().position;
      nearest = Math.min(nearest, Math.hypot(x - rock.x, z - rock.z));
    }
    expect(nearest).toBeGreaterThan(0.6);
    expect(drawn().position.z).toBeCloseTo(10, 2);
  });

  it('the donkey behind her goes round the player, too, and waits beside it when she stops', () => {
    const rock = { x: 14, z: 10 };
    let nearest = Infinity;
    const walkTo = (from: number, to: number) => {
      for (let i = from; i <= to; i++) {
        go(10 + i * 0.03);
        step(0.02, rock);
        const { x, z } = beast()!.position;
        // Its body reaches 0.9 m before and behind its middle.
        const along = Math.max(0, Math.abs(x - rock.x) - 0.9);
        nearest = Math.min(nearest, Math.hypot(along, z - rock.z));
      }
    };
    walkTo(0, 200);
    const beside = beast()!.position.z;
    expect(Math.abs(beside - rock.z)).toBeGreaterThan(0.6);
    // A talk: nobody jumps into the player.
    go(16, 10, { moving: false });
    for (let i = 0; i < 50; i++) step(0.02, rock);
    expect(beast()!.position.z).toBeCloseTo(beside, 5);
    walkTo(200, 340);
    expect(nearest).toBeGreaterThan(0.6);
    expect(beast()!.position.z).toBeCloseTo(10, 2);
  });

  it('two who walk and meet in a gate pass each other, and the donkey, too', () => {
    const courier: NpcGuideEntry = {
      ...person('courier', 100, 100),
      walk: { ...walk, companion: null },
    };
    people.setPeople([carter, courier]);
    let other = { ...place };
    people.setWalkers({
      placeOf: (id) => (id === carter.id ? place : other),
      companionOf: (id) => (id === carter.id ? behind : null),
    });
    const gaps = { walker: Infinity, donkey: Infinity };
    for (let i = 0; i <= 400; i++) {
      go(10 + i * 0.03);
      other = { x: 19 - i * 0.034, z: 10, heading: -Math.PI / 2, moving: true, to: 'home' };
      step();
      const him = scene.getObjectByName(courier.id)!.position;
      const { x, z } = drawn().position;
      gaps.walker = Math.min(gaps.walker, Math.hypot(x - him.x, z - him.z));
      gaps.donkey = Math.min(gaps.donkey, Math.hypot(behind.x - him.x, behind.z - him.z));
    }
    expect(gaps.walker).toBeGreaterThan(0.65);
    expect(gaps.donkey).toBeGreaterThan(0.6);
    expect(drawn().position.z).toBeCloseTo(10, 2);
    expect(scene.getObjectByName(courier.id)!.position.z).toBeCloseTo(10, 2);
  });

  it('by night the glow is on the lantern in her hand, the light works from before it', () => {
    const lantern = new Object3D();
    lantern.position.set(0.3, 0.9, 0.2);
    drawn().add(lantern);
    vi.spyOn(PersonFigure.prototype, 'carriedLantern', 'get').mockReturnValue(lantern);
    try {
      for (const x of [10, 10.5]) {
        go(x);
        step();
        const at = lantern.getWorldPosition(new Vector3());
        const [light] = [...nightLightSources()];
        expect(light!.glow!.x).toBeCloseTo(at.x, 6);
        expect(light!.glow!.z).toBeCloseTo(at.z, 6);
        // She walks towards +x.
        expect(light!.x - at.x).toBeCloseTo(0.35, 1);
      }
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('has who walks behind only while she is drawn, and gives nobody a second click', () => {
    expect(beast()!.position).toMatchObject({ x: 8, z: 10 });
    expect([...people.pickCandidates()]).toHaveLength(2);
    go(400);
    step(0.3);
    expect(beast()).toBeUndefined();
    expect(people.stats().figures).toBe(1);
    // She comes back, somewhere else, at once with her new place.
    go(12);
    step(0.3);
    expect(drawn().position.x).toBe(12);
    expect(beast()!.position.x).toBe(10);
  });

  it('gets no post with a lantern beside her and does not keep the loading screen up', async () => {
    const world = new NpcFigures(scene, (key) => key, {
      ...{ registry: NO_FILES, catalog: null, quality: DEFAULT_RENDER_QUALITY, promptRangeM: 5 },
    });
    world.setPeople([carter]);
    world.setWalkers(source);
    world.update(0.1, 0, flat, self, self);
    await vi.waitFor(() => expect(world.loadingNear(10, 10, 60)).toBe(0));
    world.update(0.1, 0, flat, self, self);
    expect(nightLightSources().size).toBe(0);
    world.clear();
    expect(scene.getObjectByName('person-lantern')).toBeUndefined();
  });
});
