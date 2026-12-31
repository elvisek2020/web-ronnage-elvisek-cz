import { Object3D, PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { bindPhoneMode } from '../input/phone-mode';
import { LABEL_GAP_PX, LABEL_PRIORITY } from './label-layout';
import { MAX_SLIDE_PX } from './label-slide';
import { AGGRO_MARKER_PX } from './mobs';
import {
  CROWD_CLIMB_PX,
  LABEL_UNDER_HUD_CLASS,
  MEASURE_INTERVAL_MS,
  NameplateDeclutter,
  PLATE_LIFT_FROM,
  type BubbleRef,
  type NameplateRef,
  type OwnedNameplateRef,
  plateLiftShare,
} from './nameplate-declutter';

const WIDTH = 800;
const HEIGHT = 600;
const DT = 1 / 60;

interface FakeElement {
  offsetWidth: number;
  offsetHeight: number;
  isConnected: boolean;
  style: { translate: string };
  classList: {
    toggle(name: string, on?: boolean): boolean;
    remove(name: string): void;
    contains(name: string): boolean;
  };
}

/** A minimal `classList` over a set (what the HUD fade touches). */
function fakeClassList(): FakeElement['classList'] {
  const names = new Set<string>();
  return {
    toggle(name, on) {
      const next = on ?? !names.has(name);
      if (next) names.add(name);
      else names.delete(name);
      return next;
    },
    remove(name) {
      names.delete(name);
    },
    contains(name) {
      return names.has(name);
    },
  };
}

/** Just what the declutter touches on an element (layout size, DOM presence, inline style). */
function fakeElement(width = 80, height = 30, isConnected = true): HTMLElement {
  const element: FakeElement = {
    offsetWidth: width,
    offsetHeight: height,
    isConnected,
    style: { translate: '' },
    classList: fakeClassList(),
  };
  return element as never;
}

function fake(element: HTMLElement): FakeElement {
  return element;
}

function anchor(x: number, y: number, z: number): Object3D {
  const object = new Object3D();
  object.position.set(x, y, z);
  object.updateMatrixWorld();
  return object;
}

function camera(): PerspectiveCamera {
  const cam = new PerspectiveCamera(45, WIDTH / HEIGHT, 0.5, 300);
  cam.position.set(0, 12, 12);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();
  return cam;
}

function plate(id: number, x: number, element = fakeElement()): NameplateRef {
  return { id, object: anchor(x, 2, 0), element };
}

function run(
  declutter: NameplateDeclutter,
  plates: NameplateRef[],
  frames: number,
  priorityOf: (id: number) => number = (id) => (id === 1 ? LABEL_PRIORITY.self : 0),
  bubbleOf: (id: number) => BubbleRef | null = () => null,
): void {
  const cam = camera();
  for (let i = 0; i < frames; i++) {
    declutter.update(cam, WIDTH, HEIGHT, DT, i * 16, plates, priorityOf, bubbleOf);
  }
}

describe('NameplateDeclutter', () => {
  it('lifts a nameplate standing in melee range of the own one, which stays put', () => {
    const declutter = new NameplateDeclutter();
    const self = plate(1, 0);
    const mob = plate(2, 0.4);
    run(declutter, [self, mob], 60);
    expect(self.element.style.translate).toBe('');
    expect(declutter.shiftOf(1)).toBe(0);
    // At least the box height (30 px) plus the gap.
    expect(declutter.shiftOf(2)).toBeGreaterThanOrEqual(30);
    expect(mob.element.style.translate).toBe(`0 ${-Math.round(declutter.shiftOf(2) * 10) / 10}px`);
  });

  it('leaves nameplates far apart untouched', () => {
    const declutter = new NameplateDeclutter();
    const a = plate(1, -6);
    const b = plate(2, 6);
    run(declutter, [a, b], 10);
    expect(a.element.style.translate).toBe('');
    expect(b.element.style.translate).toBe('');
  });

  it('in a crowd hides names without room, keeps the target and speakers named, never flickers', () => {
    const declutter = new NameplateDeclutter();
    const self = plate(1, 0);
    const bots = Array.from({ length: 20 }, (_, i) => ({
      ...plate(i + 2, -0.6 + i * 0.06),
      crowd: 'bot' as const,
    }));
    const bubble: BubbleRef = { object: anchor(0.4, 2.3, 0), element: fakeElement(160, 60) };
    const rank = (id: number) =>
      id === 1 ? LABEL_PRIORITY.self : id === 9 ? LABEL_PRIORITY.target : LABEL_PRIORITY.other;
    const says = (id: number) => (id === 15 ? bubble : null);
    run(declutter, [self, ...bots], 60, rank, says);
    const hidden = () => bots.filter(({ id }) => declutter.noRoom(id)).map(({ id }) => id);
    const first = hidden();
    expect(first.length).toBeGreaterThan(10);
    expect(first).not.toContain(9);
    expect(first).not.toContain(15);
    for (const { id } of bots) {
      if (id === 9 || id === 15 || first.includes(id)) continue;
      expect(declutter.shiftOf(id)).toBeLessThanOrEqual(CROWD_CLIMB_PX);
    }
    run(declutter, [self, ...bots], 60, rank, says);
    expect(hidden()).toEqual(first);
    // The crowd is gone: the last one is named again.
    const last = bots.find(({ id }) => id === first[0]) as NameplateRef;
    // (`run` counts its time from zero: past the end of the shortest time a name stays hidden.)
    run(declutter, [last], 100);
    expect(declutter.noRoom(last.id)).toBe(false);
    expect(declutter.shiftOf(last.id)).toBe(0);
  });

  it('a bot never pushes the name of a creature away', () => {
    const declutter = new NameplateDeclutter();
    const mob = plate(5, 0);
    const bot = { ...plate(6, 0.1), crowd: 'bot' as const };
    bot.object.position.y -= 0.3;
    bot.object.updateMatrixWorld();
    run(declutter, [bot, mob], 30, () => LABEL_PRIORITY.other);
    expect(declutter.targetOf(5)).toBe(0);
    expect(declutter.targetOf(6)).toBeGreaterThan(0);
  });

  it('moves the speech bubble together with its owner', () => {
    const declutter = new NameplateDeclutter();
    const self = plate(1, 0);
    const other = plate(2, 0.4);
    const bubble: BubbleRef = { object: anchor(0.4, 2.3, 0), element: fakeElement(160, 60) };
    run(declutter, [self, other], 60, undefined, (id) => (id === 2 ? bubble : null));
    expect(bubble.element.style.translate).not.toBe('');
    expect(bubble.element.style.translate).toBe(other.element.style.translate);
  });

  it('a bubble lifts the nameplate it would cover', () => {
    // The own player speaks; a mob stands next to it farther from the camera (higher on screen,
    // clear of the nameplate itself but under the bubble).
    const self = plate(1, 0);
    const mob: NameplateRef = { id: 2, object: anchor(0.5, 2, -1.6), element: fakeElement() };
    const bubble: BubbleRef = { object: anchor(0, 2.3, 0), element: fakeElement(200, 70) };
    const quiet = new NameplateDeclutter();
    run(quiet, [self, mob], 60);
    expect(quiet.shiftOf(2)).toBe(0);
    const talking = new NameplateDeclutter();
    run(talking, [self, mob], 60, undefined, (id) => (id === 1 ? bubble : null));
    expect(talking.shiftOf(1)).toBe(0);
    expect(talking.shiftOf(2)).toBeGreaterThan(0);
  });

  it('resets labels that left the layout and skips hidden ones', () => {
    const declutter = new NameplateDeclutter();
    const self = plate(1, 0);
    const mob = plate(2, 0.4);
    run(declutter, [self, mob], 30);
    expect(mob.element.style.translate).not.toBe('');
    mob.object.visible = false;
    run(declutter, [self, mob], 1);
    expect(mob.element.style.translate).toBe('');
    expect(declutter.tracked).toBe(1);
    mob.object.visible = true;
    run(declutter, [self, mob], 30);
    expect(mob.element.style.translate).not.toBe('');
    run(declutter, [self], 1);
    expect(mob.element.style.translate).toBe('');
    declutter.reset();
    expect(declutter.tracked).toBe(0);
  });

  it('waits for a size before laying a label out', () => {
    const declutter = new NameplateDeclutter();
    const self = plate(1, 0);
    const hidden = plate(2, 0.4, fakeElement(0, 0));
    run(declutter, [self, hidden], 5);
    expect(declutter.tracked).toBe(1);
    expect(hidden.element.style.translate).toBe('');
  });

  it('keeps two mobs stacked over the own nameplate in order while they jitter (F1)', () => {
    // Two chasers at the same depth next to the player; their depth wobbles by ±2 cm (about
    // ±0.7 px on screen) every frame, as re-planned paths do.
    const declutter = new NameplateDeclutter();
    const self = plate(1, 0);
    const a: NameplateRef = { id: 2, object: anchor(-0.25, 2, -0.1), element: fakeElement() };
    const b: NameplateRef = { id: 3, object: anchor(0.25, 2, -0.1), element: fakeElement() };
    const cam = camera();
    let seed = 11;
    const noise = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return (seed / 0x7fffffff - 0.5) * 0.04;
    };
    let upper: number | null = null;
    let swaps = 0;
    for (let i = 0; i < 600; i++) {
      for (const ref of [a, b]) {
        ref.object.position.z = -0.1 + noise();
        ref.object.updateMatrixWorld();
      }
      declutter.update(
        cam,
        WIDTH,
        HEIGHT,
        DT,
        i * 16,
        [self, a, b],
        (id) => (id === 1 ? LABEL_PRIORITY.self : LABEL_PRIORITY.other),
        () => null,
      );
      expect(declutter.targetOf(2)).toBeGreaterThan(0);
      expect(declutter.targetOf(3)).toBeGreaterThan(0);
      const top = declutter.targetOf(2) > declutter.targetOf(3) ? 2 : 3;
      if (upper !== null && top !== upper) swaps++;
      upper = top;
    }
    expect(swaps).toBe(0);
  });

  it('does not push a label above the top edge of the layer (F2)', () => {
    // Two labels about 40 px below the top of the view (the camera looks down from 12 m).
    const cam = camera();
    const far = (id: number, x: number, z: number): NameplateRef => ({
      id,
      object: anchor(x, 2, z),
      element: fakeElement(),
    });
    const low = far(2, 0, -9);
    const high = far(3, 0.2, -9.1);
    const naturalTop = (ref: NameplateRef) => {
      const p = new Vector3().setFromMatrixPosition(ref.object.matrixWorld).project(cam);
      return (-p.y * 0.5 + 0.5) * HEIGHT - 30;
    };
    // Sanity: without the clamp `high` would climb beyond y = 0.
    expect(naturalTop(high)).toBeGreaterThan(0);
    expect(naturalTop(high)).toBeLessThan(30 + LABEL_GAP_PX);
    const declutter = new NameplateDeclutter();
    run(declutter, [low, high], 60, () => LABEL_PRIORITY.other);
    expect(declutter.targetOf(2)).toBe(0);
    expect(declutter.targetOf(3)).toBeGreaterThan(0);
    expect(declutter.targetOf(3)).toBeCloseTo(naturalTop(high), 6);
  });

  it('a new bubble follows its owner from its first frame and holds the neighbours (F3)', () => {
    // Player 2 stands next to the own player (lifted above it) and talks; mob 3 farther back
    // sits under the bubble and is lifted above it.
    const self = plate(1, 0);
    const talker = plate(2, 0.4);
    const mob: NameplateRef = { id: 3, object: anchor(0.5, 2, -1.6), element: fakeElement() };
    const first: BubbleRef = { object: anchor(0.4, 2.3, 0), element: fakeElement(200, 70) };
    const declutter = new NameplateDeclutter();
    const cam = camera();
    let bubble = first;
    let frame = 0;
    const step = () =>
      declutter.update(
        cam,
        WIDTH,
        HEIGHT,
        DT,
        frame++ * 16,
        [self, talker, mob],
        (id) => (id === 1 ? LABEL_PRIORITY.self : LABEL_PRIORITY.other),
        (id) => (id === 2 ? bubble : null),
      );
    for (let i = 0; i < 60; i++) step();
    const mobTarget = declutter.targetOf(3);
    const talkerTarget = declutter.targetOf(2);
    expect(talkerTarget).toBeGreaterThan(0);
    expect(mobTarget).toBeGreaterThan(talkerTarget);

    // A new line replaces the bubble: the new element is not in the DOM yet (no size).
    const next: BubbleRef = { object: anchor(0.4, 2.3, 0), element: fakeElement(0, 0, false) };
    bubble = next;
    step();
    expect(next.element.style.translate).not.toBe('');
    expect(next.element.style.translate).toBe(talker.element.style.translate);
    expect(first.element.style.translate).toBe('');
    expect(declutter.targetOf(3)).toBe(mobTarget);
    expect(declutter.targetOf(2)).toBe(talkerTarget);

    // The CSS2D render appended it: from now on it is measured and part of the owner's box.
    Object.assign(fake(next.element), { offsetWidth: 200, offsetHeight: 70, isConnected: true });
    step();
    expect(declutter.targetOf(3)).toBe(mobTarget);
    expect(next.element.style.translate).toBe(talker.element.style.translate);
  });

  it('holds the targets for at most one frame while a bubble has no size (F3)', () => {
    const self = plate(1, 0);
    const talker = plate(2, 0.4);
    const mob: NameplateRef = { id: 3, object: anchor(0.5, 2, -1.6), element: fakeElement() };
    const sized: BubbleRef = { object: anchor(0.4, 2.3, 0), element: fakeElement(200, 70) };
    const detached: BubbleRef = {
      object: anchor(0.4, 2.3, 0),
      element: fakeElement(0, 0, false),
    };
    let bubble: BubbleRef = sized;
    const declutter = new NameplateDeclutter();
    const bubbleOf = (id: number) => (id === 2 ? bubble : null);
    run(declutter, [self, talker, mob], 60, undefined, bubbleOf);
    const lifted = declutter.targetOf(3);
    bubble = detached;
    run(declutter, [self, talker, mob], 1, undefined, bubbleOf);
    expect(declutter.targetOf(3)).toBe(lifted);
    // Still not in the DOM a frame later: lay out without it instead of freezing.
    run(declutter, [self, talker, mob], 1, undefined, bubbleOf);
    expect(declutter.targetOf(3)).toBeLessThan(lifted);
  });

  it('measures a nameplate again as soon as its size key changes (F4)', () => {
    // The mob is selected: its HP bar appears (+6 px) and it becomes the target.
    const self = plate(1, 0);
    const selfAbove: OwnedNameplateRef = {
      id: 2,
      object: anchor(0.4, 2, 0),
      element: fakeElement(),
      extraLeftPx: 0,
      sizeKey: 0,
    };
    const neighbour = plate(3, 0.2);
    const cam = camera();
    const declutter = new NameplateDeclutter();
    const priority = (id: number) =>
      id === 1 ? LABEL_PRIORITY.self : id === 2 ? LABEL_PRIORITY.target : LABEL_PRIORITY.other;
    const at = (nowMs: number) =>
      declutter.update(
        cam,
        WIDTH,
        HEIGHT,
        DT,
        nowMs,
        [self, selfAbove, neighbour],
        priority,
        () => null,
      );
    at(0);
    const before = declutter.targetOf(3);
    fake(selfAbove.element).offsetHeight = 36;
    // Without a key change the cached size stays until the interval elapses.
    at(16);
    expect(declutter.targetOf(3)).toBe(before);
    selfAbove.sizeKey++;
    at(32);
    expect(32).toBeLessThan(MEASURE_INTERVAL_MS);
    expect(declutter.targetOf(3)).toBeCloseTo(before + 6, 6);
  });

  it('widens a mob box by the whole rotated aggression marker (F6)', () => {
    // `.nameplate__aggro`: 12 px square at left -16 px rotated by 45° (controls.css).
    const side = 12;
    const reach = 16 - side / 2 + (side * Math.SQRT2) / 2;
    expect(AGGRO_MARKER_PX).toBeGreaterThanOrEqual(reach);
    expect(AGGRO_MARKER_PX).toBeLessThan(reach + 2);
  });

  it('keeps no references to the nameplates between frames', () => {
    const declutter = new NameplateDeclutter();
    const self = plate(1, 0);
    const mob = plate(2, 0.4);
    run(declutter, [self, mob], 3);
    const pooled = (declutter as unknown as { entries: { ref: unknown; bubble: unknown }[] })
      .entries;
    expect(pooled.length).toBe(2);
    for (const entry of pooled) {
      expect(entry.ref).toBeNull();
      expect(entry.bubble).toBeNull();
    }
    // The pool is reused, not grown, frame after frame.
    run(declutter, [self, mob], 3);
    expect(pooled.length).toBe(2);
  });

  it('does nothing without a layer size', () => {
    const declutter = new NameplateDeclutter();
    const self = plate(1, 0);
    const mob = plate(2, 0.4);
    declutter.update(
      camera(),
      0,
      0,
      DT,
      0,
      [self, mob],
      () => 0,
      () => null,
    );
    expect(declutter.tracked).toBe(0);
  });

  it('moves the plate of a person out from under the HUD, hides it with the person only (M6)', () => {
    const person = (id: number, x: number, keep = false): NameplateRef => ({
      ...plate(id, x),
      slide: { bodyM: 2, keep },
    });
    const drawnRight = (ref: NameplateRef) =>
      Number.parseFloat(ref.element.style.translate.split('px')[0] ?? '');
    const declutter = new NameplateDeclutter();
    const near = person(-1001, 0);
    run(declutter, [near], 2);
    expect(near.element.style.translate).toBe('');
    // The panel ends 10 px left of the figure's middle: only the plate is under it.
    declutter.setOccluders([{ left: 0, top: 0, right: WIDTH / 2 - 10, bottom: HEIGHT }]);
    run(declutter, [near], 60);
    expect(declutter.underHud(-1001)).toBe(false);
    expect(drawnRight(near)).toBeCloseTo(35, 0);
    // Two of them never slide onto each other.
    const other = person(-1002, 0.6);
    run(declutter, [near, other], 90);
    expect(declutter.underHud(-1002)).toBe(false);
    // The figure itself is covered: the plate goes, unless it carries the talk prompt.
    declutter.setOccluders([{ left: 0, top: 0, right: WIDTH / 2 + 60, bottom: HEIGHT }]);
    run(declutter, [near], 2);
    expect(declutter.underHud(-1001)).toBe(true);
    run(declutter, [person(-1001, 0, true)], 2);
    expect(declutter.underHud(-1001)).toBe(false);
  });

  it('the plate of a slim post stays beside it: a stated width, not that of a figure (ADR 0065)', () => {
    const moved = (widthM?: number) => {
      const declutter = new NameplateDeclutter();
      const post: NameplateRef = {
        ...plate(-300, 0),
        slide: { bodyM: 2, keep: false, ...(widthM === undefined ? {} : { widthM }) },
      };
      // A banner over the head of the post: the nearest free place is beside its top.
      const top = new Vector3(0, 2, 0).project(camera()).y;
      const bottom = ((1 - top) / 2) * HEIGHT - 2;
      declutter.setOccluders([{ left: 0, top: 0, right: WIDTH, bottom }]);
      run(declutter, [post], 90);
      expect(declutter.underHud(-300)).toBe(false);
      return Math.abs(Number.parseFloat(post.element.style.translate.split('px')[0] ?? ''));
    };
    // Half of the plate, the gap and half of the thing.
    expect(moved(0.2)).toBeGreaterThan(45);
    expect(moved(0.2)).toBeLessThan(moved() - 5);
    // The post leans away in the picture and one side is taken: no place beside it, so the name goes.
    const declutter = new NameplateDeclutter();
    const leaning = (widthM?: number): NameplateRef => ({
      ...plate(-300, 7),
      slide: { bodyM: 2, keep: false, ...(widthM === undefined ? {} : { widthM }) },
    });
    const at = new Vector3(7, 2, 0).project(camera());
    const [x, y] = [((at.x + 1) / 2) * WIDTH, ((1 - at.y) / 2) * HEIGHT];
    declutter.setOccluders([
      { left: x - 45, top: 0, right: WIDTH, bottom: y + 12 },
      { left: 0, top: y + 40, right: WIDTH, bottom: HEIGHT },
    ]);
    run(declutter, [leaning()], 90);
    expect(declutter.underHud(-300)).toBe(false);
    run(declutter, [leaning(0.2)], 90);
    expect(declutter.underHud(-300)).toBe(true);
  });

  it('the plate of a post between two windows hides, it does not go to their lower edge', () => {
    const declutter = new NameplateDeclutter();
    const post: NameplateRef = {
      ...plate(-300, 0),
      slide: { bodyM: 2, keep: false, widthM: 0.4 },
    };
    const feet = ((1 - new Vector3(0, 0, 0).project(camera()).y) / 2) * HEIGHT;
    // The post itself shows between them, its plate has room only far below.
    const bottom = feet + 200;
    declutter.setOccluders([
      { left: 0, top: 0, right: WIDTH / 2 - 25, bottom },
      { left: WIDTH / 2 + 25, top: 0, right: WIDTH, bottom },
    ]);
    run(declutter, [post], 90);
    expect(declutter.underHud(-300)).toBe(true);
    expect(post.element.style.translate).toBe('');
    declutter.setOccluders([]);
    run(declutter, [post], 2);
    expect(declutter.underHud(-300)).toBe(false);
  });

  describe('no two plates lie over each other: the less important one hides', () => {
    const person = (id: number, x: number, keep = false): NameplateRef => ({
      ...plate(id, x),
      slide: { bodyM: 2, keep },
    });
    /** Where a plate is drawn, null = it is not. */
    const drawn = (declutter: NameplateDeclutter, { id, object, element }: NameplateRef) => {
      if (declutter.underHud(id) || declutter.noRoom(id)) return null;
      const at = new Vector3().setFromMatrixPosition(object.matrixWorld).project(camera());
      const [x = 0, y = 0] = (element.style.translate || '0')
        .split(' ')
        .map((v) => Number.parseFloat(v));
      const left = ((at.x + 1) / 2) * WIDTH - element.offsetWidth / 2 + x;
      const bottom = ((1 - at.y) / 2) * HEIGHT + y;
      return {
        left,
        right: left + element.offsetWidth,
        top: bottom - element.offsetHeight,
        bottom,
      };
    };
    const lying = (declutter: NameplateDeclutter, plates: readonly NameplateRef[]) => {
      const boxes = plates.flatMap((ref) => drawn(declutter, ref) ?? []);
      return boxes.filter((a, i) =>
        boxes.slice(i + 1).some((b) => {
          const wide = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          return wide > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
        }),
      ).length;
    };

    it('a prompt that has nowhere else to go wins over the name it lands on', () => {
      const declutter = new NameplateDeclutter();
      // 1280 × 720 with the character window open: a strip of the square is left, the guard is behind the window
      // and her prompt goes to the own character, over the innkeeper who stands there.
      const guard = person(-1001, 4, true);
      const innkeeper = person(-1002, -0.5);
      const own = { x: 0, y: 0, z: 0, heightM: 1.8, ringM: 0.9 };
      const strip = { left: WIDTH / 2 - 75, right: WIDTH / 2 + 45 };
      const windows = [
        { left: 0, top: 0, right: strip.left, bottom: HEIGHT },
        { left: strip.right, top: 0, right: WIDTH, bottom: HEIGHT },
        { left: 0, top: 0, right: WIDTH, bottom: HEIGHT / 2 - 115 },
        { left: 0, top: HEIGHT / 2 + 25, right: WIDTH, bottom: HEIGHT },
      ];
      declutter.setOwnFigure(own);
      declutter.setOccluders(windows);
      run(declutter, [innkeeper, guard], 90);
      expect(lying(declutter, [innkeeper, guard])).toBe(0);
      expect(declutter.noRoom(-1001)).toBe(false);
      expect(declutter.noRoom(-1002)).toBe(true);
      // The window closed: both are named again, each at home.
      declutter.setOccluders([]);
      declutter.setOwnFigure(null);
      // (`run` counts its time from zero: past the end of the shortest time a name stays hidden.)
      run(declutter, [innkeeper, guard], 130);
      expect([guard, innkeeper].map(({ id }) => declutter.noRoom(id))).toEqual([false, false]);
    });

    it('who says something is not hidden under the name of a silent neighbour', () => {
      // No room to climb, like at the upper edge: only one of the two is named.
      const hiddenOf = (speaks: number | null) => {
        const declutter = new NameplateDeclutter({ maxShiftPx: 0 });
        const plates = [-1001, -1002].map((id, i) => ({
          ...plate(id, i * 0.2),
          slide: { bodyM: 2, keep: false, speaks: speaks === id },
        }));
        run(declutter, plates, 90);
        return plates.filter(({ id }) => declutter.noRoom(id)).map(({ id }) => id);
      };
      const [loser] = hiddenOf(null);
      expect(loser).toBeDefined();
      expect(hiddenOf(loser!)).toEqual([loser === -1001 ? -1002 : -1001]);
    });

    it('a name beside the place of a moved plate stays while the slot of that plate changes', () => {
      const declutter = new NameplateDeclutter();
      const guard = person(-1001, 0);
      const y = (z: number, up: number) =>
        ((1 - new Vector3(0, up, z).project(camera()).y) / 2) * HEIGHT;
      // The window ends right under her head: her plate stands under her feet.
      declutter.setOccluders([{ left: 0, top: 0, right: WIDTH, bottom: y(0, 2) + 4 }]);
      run(declutter, [guard], 30);
      expect(drawn(declutter, guard)?.top).toBeCloseTo(y(0, 0) + 5, 0);
      // A wolf whose name ends right above it.
      let z = 0;
      while (y(z, 1) < y(0, 0) + 2) z += 0.01;
      const wolf = { ...plate(4, 0), object: anchor(0, 1, z) };
      // Under the window a creature takes the slot over her head.
      const boar = plate(5, 0);
      const rank = (id: number) => (id === 5 ? LABEL_PRIORITY.target : LABEL_PRIORITY.other);
      for (let i = 30; i < 90; i++) {
        declutter.update(
          camera(),
          WIDTH,
          HEIGHT,
          DT,
          i * 16,
          [guard, wolf, boar],
          rank,
          () => null,
        );
        expect(
          [-1001, 4].map((id) => declutter.noRoom(id)),
          `frame ${i}`,
        ).toEqual([false, false]);
      }
      expect(declutter.targetOf(-1001)).toBeGreaterThan(20);
    });

    it('wherever people, creatures and the window stand, and the names that stay do not blink', () => {
      const seen: number[] = [];
      for (let round = 0; round < 60; round++) {
        const at = (i: number) => (((round * 37 + i * 53) % 100) / 100) * 9 - 4.5;
        const people = [0, 1, 2, 3].map((i) => person(-1001 - i, at(i), i === round % 5));
        const creatures = [4, 5].map((i) => plate(i, at(i)));
        const plates = [...people, ...creatures];
        const declutter = new NameplateDeclutter();
        declutter.setOwnFigure({ x: at(6), y: 0, z: 1, heightM: 1.8, ringM: 0.9 });
        declutter.setOccluders([
          { left: 420 + (round % 7) * 20, top: 0, right: WIDTH, bottom: HEIGHT },
          { left: 0, top: 0, right: 300 - (round % 11) * 20, bottom: HEIGHT },
          { left: 0, top: 0, right: WIDTH, bottom: 170 + (round % 3) * 10 },
        ]);
        const rank = (id: number) => (id === 4 ? LABEL_PRIORITY.target : LABEL_PRIORITY.other);
        const named = new Set<string>();
        for (let i = 0; i < 200; i++) {
          declutter.update(camera(), WIDTH, HEIGHT, DT, i * 16, plates, rank, () => null);
          if (i >= 60) named.add(plates.map(({ id }) => Number(declutter.noRoom(id))).join(''));
        }
        expect(named.size, `round ${round}`).toBe(1);
        seen.push(lying(declutter, plates));
      }
      expect(seen).toEqual(seen.map(() => 0));
    });
  });

  it('on a phone no name lies over the own character', () => {
    const page = { classList: { toggle: () => true } } as unknown as Pick<HTMLElement, 'classList'>;
    const device = { handheld: false, screen: { width: 956, height: 440 } };
    const ownAt = { x: 0, y: 0, z: -1.6, heightM: 1.8, ringM: 0.9 };
    // A creature before it, whose plate reaches over the character, and one far enough away.
    const hiddenOf = (search: string) => {
      bindPhoneMode(page, { ...device, search });
      const declutter = new NameplateDeclutter();
      declutter.setOwnFigure(ownAt);
      const creatures = [plate(3, -0.6), plate(4, 6)];
      run(declutter, creatures, 90);
      bindPhoneMode(page, { ...device, search: '?phone=0' });
      return creatures.map(({ id }) => declutter.underHud(id));
    };
    expect(hiddenOf('?phone=0')).toEqual([false, false]);
    expect(hiddenOf('?phone=1')).toEqual([true, false]);
  });

  it('the prompt stands beside the own character, not on it, and never goes away (M6)', () => {
    const declutter = new NameplateDeclutter();
    const talk: NameplateRef = { ...plate(-1001, 0), slide: { bodyM: 2, keep: true } };
    // The player stands right behind the person: higher on the screen, under the plate.
    const own = { x: 0, y: 0, z: -1.6, heightM: 1.8, ringM: 0.92 };
    run(declutter, [talk], 2);
    expect(talk.element.style.translate).toBe('');
    declutter.setOwnFigure(own);
    run(declutter, [talk], 90);
    expect(talk.element.style.translate).not.toBe('');
    expect(declutter.underHud(-1001)).toBe(false);
    // With no free place at all it stays above the head.
    declutter.setOccluders([{ left: 0, top: 0, right: WIDTH, bottom: HEIGHT }]);
    run(declutter, [talk], 90);
    expect(declutter.underHud(-1001)).toBe(false);
    declutter.setOccluders([]);
    declutter.setOwnFigure(null);
    run(declutter, [talk], 90);
    expect(talk.element.style.translate).toBe('');
  });

  it('a prompt whose thing lies under the chat goes to the own character (M6.1)', () => {
    const declutter = new NameplateDeclutter();
    const thing: NameplateRef = { ...plate(-901, -5), slide: { bodyM: 1, keep: true } };
    declutter.setOwnFigure({ x: 0, y: 0, z: 0, heightM: 1.8, ringM: 0.9 });
    // The chat ends just before the character: no free place near the thing.
    const chat = { left: 0, top: 0, right: WIDTH / 2 - 90, bottom: HEIGHT };
    declutter.setOccluders([chat]);
    run(declutter, [thing], 90);
    const moved = Number.parseFloat(thing.element.style.translate.split('px')[0] ?? '');
    expect(declutter.underHud(-901)).toBe(false);
    // Far more than a plate slides on its own, and past the edge of the chat.
    expect(moved).toBeGreaterThan(MAX_SLIDE_PX);
  });

  it('leaves the banner of a place to its words: also the own plate goes (M6.3)', () => {
    const declutter = new NameplateDeclutter();
    const own = { ...plate(1, 0), slide: { bodyM: 2, keep: true } };
    const box = { left: WIDTH / 2 - 80, top: 0, right: WIDTH / 2 + 80, bottom: HEIGHT / 2 + 20 };
    declutter.setOccluders([box]);
    run(declutter, [own], 2);
    expect(declutter.underHud(1)).toBe(false);
    declutter.setOccluders([{ ...box, clears: true }]);
    run(declutter, [own], 2);
    expect(declutter.underHud(1)).toBe(true);
    declutter.setOccluders([]);
    run(declutter, [own], 2);
    expect(declutter.underHud(1)).toBe(false);
  });

  it('fades labels drawn under a HUD rectangle and only those (M4.11 polish)', () => {
    const declutter = new NameplateDeclutter();
    const self = plate(1, 0);
    const far = plate(2, 6);
    run(declutter, [self, far], 2);
    expect(declutter.underHud(1)).toBe(false);
    // A HUD panel over the screen centre (where the own nameplate is drawn).
    declutter.setOccluders([{ left: 0, top: 0, right: WIDTH / 2 + 20, bottom: HEIGHT }]);
    run(declutter, [self, far], 2);
    expect(declutter.underHud(1)).toBe(true);
    expect(fake(self.element).classList.contains(LABEL_UNDER_HUD_CLASS)).toBe(true);
    expect(declutter.underHud(2)).toBe(false);
    expect(fake(far.element).classList.contains(LABEL_UNDER_HUD_CLASS)).toBe(false);
    // The panel closed: the label is drawn normally again.
    declutter.setOccluders([]);
    run(declutter, [self, far], 1);
    expect(fake(self.element).classList.contains(LABEL_UNDER_HUD_CLASS)).toBe(false);
    // A label leaving the layout loses the fade.
    declutter.setOccluders([{ left: 0, top: 0, right: WIDTH, bottom: HEIGHT }]);
    run(declutter, [self], 1);
    expect(fake(self.element).classList.contains(LABEL_UNDER_HUD_CLASS)).toBe(true);
    declutter.reset();
    expect(fake(self.element).classList.contains(LABEL_UNDER_HUD_CLASS)).toBe(false);
  });
});

describe('plates in a steep view (M4.14)', () => {
  const RADIUS = 1;
  const lifted = (tiltDeg: number, distance: number, ref: NameplateRef) => {
    const cam = new PerspectiveCamera(45, WIDTH / HEIGHT, 0.5, 300);
    const tilt = (tiltDeg * Math.PI) / 180;
    cam.up.set(0, Math.cos(tilt), -Math.sin(tilt));
    cam.position.set(0, Math.sin(tilt) * distance, Math.cos(tilt) * distance);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld();
    const declutter = new NameplateDeclutter();
    declutter.update(
      cam,
      WIDTH,
      HEIGHT,
      DT,
      0,
      [ref],
      () => 0,
      () => null,
    );
    return -Number.parseFloat((ref.element.style.translate || '0 0px').split(' ')[1] ?? '0') || 0;
  };
  const body = (): NameplateRef => ({ ...plate(1, 0), bodyRadiusM: RADIUS });

  it('comes in from 65° and is full straight down', () => {
    expect(plateLiftShare((45 * Math.PI) / 180)).toBe(0);
    expect(plateLiftShare(PLATE_LIFT_FROM)).toBe(0);
    expect(plateLiftShare((78 * Math.PI) / 180)).toBeGreaterThan(0.3);
    expect(plateLiftShare(Math.PI / 2)).toBe(1);
  });

  it('moves a plate off the figure by its projected radius, more when zoomed in', () => {
    expect(lifted(45, 22, body())).toBe(0);
    // 600 px, fov 45°, the plate anchor 2 m above the ground.
    const expected = (RADIUS * 300) / Math.tan(Math.PI / 8) / (22 - 2);
    expect(lifted(90, 22, body())).toBeCloseTo(expected, -0.5);
    expect(lifted(90, 10, body())).toBeGreaterThan(2 * expected);
  });

  it('leaves labels without a body (ground loot) at their place', () => {
    expect(lifted(90, 22, plate(1, 0))).toBe(0);
  });
});
