import { describe, expect, it } from 'vitest';
import {
  TAB_CYCLE_MS,
  TAB_PICKED_MS,
  TabCycle,
  attackerOrder,
  inPicture,
  tabOrder,
  type TabCandidate,
  type TabView,
} from './tab-target';

/** The camera looks along +z. */
const VIEW: TabView = { self: { x: 0, z: 0 }, forward: { x: 0, z: 1 } };
const mob = (id: number, x: number, z: number, patch: Partial<TabCandidate> = {}) => ({
  id,
  x,
  z,
  dead: false,
  attacksMe: false,
  visible: z > 0,
  ...patch,
});

describe('tabOrder', () => {
  it('who attacks me comes first, then the nearest in the picture', () => {
    const mobs = [mob(1, 0, 5), mob(2, 0, 20, { attacksMe: true }), mob(3, 0, 9)];
    expect(tabOrder(mobs, VIEW)).toEqual([2, 1, 3]);
  });

  it('whom a friend is after comes before the others, but not before who attacks me', () => {
    const mobs = [
      ...[mob(1, 0, 5), mob(2, 0, 20, { hunted: true }), mob(3, 0, 30, { attacksMe: true })],
      mob(4, 0, -4, { hunted: true }),
    ];
    expect(tabOrder(mobs, VIEW)).toEqual([3, 2, 1]);
  });

  it('prefers the direction the camera looks', () => {
    // 8 m to the side against 10 m straight ahead.
    const mobs = [mob(1, 8, 0.5), mob(2, 0, 10)];
    expect(tabOrder(mobs, VIEW)).toEqual([2, 1]);
    // Right beside the character it is still the nearest.
    expect(tabOrder([mob(1, 3, 0.5), mob(2, 0, 10)], VIEW)).toEqual([1, 2]);
  });

  it('never offers one behind the camera while another is visible, not even an attacker', () => {
    const behind = mob(1, 0, -3, { attacksMe: true });
    expect(tabOrder([behind, mob(2, 0, 30)], VIEW)).toEqual([2]);
    expect(tabOrder([behind, mob(2, 0, -2)], VIEW)).toEqual([1, 2]);
  });

  it('leaves out the dead, the far and those under a window', () => {
    const mobs = [
      mob(1, 0, 2, { dead: true }),
      mob(2, 0, 41),
      mob(3, 0, 4, { visible: false }),
      mob(4, 0, 12),
    ];
    expect(tabOrder(mobs, VIEW)).toEqual([4]);
    expect(tabOrder([], VIEW)).toEqual([]);
  });
});

it('attackerOrder: only who attacks me, those in the picture first, at any place in it', () => {
  const mobs = [mob(1, 0, 3), mob(2, 0, 12), mob(3, 0, 9), mob(4, 0, -2)];
  for (const m of mobs) m.attacksMe = m.id !== 1;
  const behind = mobs[3];
  if (behind) behind.visible = false;
  const order = (...fallen: number[]) => attackerOrder(mobs, VIEW, new Set(fallen));
  expect(order()).toEqual([3, 2]);
  // Behind the camera when those in the picture have just died.
  expect(order(3, 2)).toEqual([4]);
  expect(order(3, 2, 4)).toEqual([]);
});

describe('inPicture', () => {
  const window = { left: 500, top: 100, right: 900, bottom: 700 };

  it('knows the edges of the picture and what is behind the camera', () => {
    expect(inPicture({ x: 0, y: 0, z: 0.9 }, 1000, 800, [])).toBe(true);
    expect(inPicture({ x: 1.01, y: 0, z: 0.9 }, 1000, 800, [])).toBe(false);
    expect(inPicture({ x: 0, y: -1.2, z: 0.9 }, 1000, 800, [])).toBe(false);
    expect(inPicture({ x: 0, y: 0, z: 1.2 }, 1000, 800, [])).toBe(false);
    expect(inPicture({ x: Number.NaN, y: 0, z: 0 }, 1000, 800, [])).toBe(false);
  });

  it('leaves out what a window covers', () => {
    // 0.4 to the right of the middle = 700 px.
    expect(inPicture({ x: 0.4, y: 0, z: 0.9 }, 1000, 800, [window])).toBe(false);
    expect(inPicture({ x: -0.4, y: 0, z: 0.9 }, 1000, 800, [window])).toBe(true);
    // y grows upwards in the projection: high above the window.
    expect(inPicture({ x: 0.4, y: 0.9, z: 0.9 }, 1000, 800, [window])).toBe(true);
  });
});

describe('TabCycle', () => {
  it('goes on while pressed quickly and starts again at the best after a pause', () => {
    const cycle = new TabCycle();
    const mobs = [mob(1, 0, 3), mob(2, 0, 6), mob(3, 0, 9)];
    let now = 0;
    let target: number | null = null;
    const press = (after: number) => (target = cycle.next(mobs, VIEW, target, (now += after)));
    expect([press(0), press(400), press(400), press(400)]).toEqual([1, 2, 3, 1]);
    press(400);
    // The best is selected already: the next best is what a new press can add.
    target = 1;
    expect(press(TAB_CYCLE_MS + 1)).toBe(2);
    target = 3;
    expect(press(TAB_CYCLE_MS + 1)).toBe(1);
  });

  it('shows every creature once per round although all of them move', () => {
    const cycle = new TabCycle();
    const mobs = Array.from({ length: 8 }, (_, i) => mob(i + 1, (i % 3) - 1, 3 + i));
    const seen: number[] = [];
    let target: number | null = null;
    for (let press = 0; press < mobs.length; press++) {
      target = cycle.next(mobs, VIEW, target, press * 300);
      if (target !== null) seen.push(target);
      // Everybody runs about: the order by distance changes between any two presses.
      for (const m of mobs) m.z = 3 + ((m.z * 7 + m.id * 5 + press * 3) % 20);
    }
    expect(new Set(seen).size).toBe(mobs.length);
  });

  it('takes a new attacker at once, also in the middle of a round', () => {
    const cycle = new TabCycle();
    const mobs = [mob(1, 0, 3), mob(2, 0, 6), mob(3, 0, 9)];
    expect(cycle.next(mobs, VIEW, null, 0)).toBe(1);
    const third = mobs[2];
    if (third) third.attacksMe = true;
    expect(cycle.next(mobs, VIEW, 1, 300)).toBe(3);
  });

  it('a press right after the game has chosen the next attacker keeps him, the next one goes on', () => {
    const cycle = new TabCycle();
    const mobs = [mob(1, 0, 3), mob(2, 0, 6), mob(3, 0, 9)];
    cycle.picked(2, 1000);
    expect(cycle.next(mobs, VIEW, 2, 1000 + TAB_PICKED_MS - 1)).toBe(2);
    expect(cycle.next(mobs, VIEW, 2, 1000 + TAB_PICKED_MS)).toBe(1);
    // Somebody else is selected by now, or the press comes later: it is meant as ever.
    cycle.picked(2, 9000);
    expect(cycle.next(mobs, VIEW, 3, 9100)).toBe(1);
    cycle.picked(2, 19_000);
    expect(cycle.next(mobs, VIEW, 2, 19_000 + TAB_PICKED_MS)).toBe(1);
  });

  it('knows an attack of the game itself that came too late, for a moment', () => {
    const cycle = new TabCycle();
    const [dead, far] = [{ reason: 'target_dead' }, { reason: 'out_of_range' }];
    expect(cycle.missed(dead, 0)).toBe(false);
    cycle.picked(2, 1000);
    cycle.next([mob(2, 0, 3)], VIEW, 2, 1100);
    expect(cycle.missed(dead, 1500)).toBe(true);
    expect(cycle.missed(far, 1500)).toBe(false);
    expect(cycle.missed(dead, 3100)).toBe(false);
  });

  it('with one creature it stays on it, with none it selects nothing', () => {
    const cycle = new TabCycle();
    expect(cycle.next([mob(7, 0, 3)], VIEW, 7, 0)).toBe(7);
    expect(cycle.next([], VIEW, 7, 100)).toBeNull();
  });
});
