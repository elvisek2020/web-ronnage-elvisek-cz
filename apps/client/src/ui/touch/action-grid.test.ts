import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorldContext } from '../../host/context';
import type { Ground } from '../../host/parts';
import { KEY_ORDER } from '../../host/parts';
import { DROPS, PLAYER_ACTIONS } from '../../host/tokens';
import { initialActionBarState, type ActionBarState } from '../action-bar';
import { byClass, byTestId, FakeElement, find, installFakeDocument } from '../admin/test-dom';
import type { BarView } from '../combat-hud';
import { actionGrid, grabKind, LABELS_SHOWN_MS, LongWalk } from './action-grid';
import type { TouchHooks } from './part';
import { DOWN_CLASS, PRESS_SHOWN_MS } from './press';

describe('what „Vzít“ says (M6.7)', () => {
  const offers = (at: number | null, drop = false) =>
    grabKind({ taken: (order) => at !== null && at < order }, () => drop);

  it('follows the order of the key: a thing at hand, a person, a place, a thing in sight, a drop', () => {
    expect(offers(KEY_ORDER.object, true)).toBe('use');
    expect(offers(KEY_ORDER.person, true)).toBe('talk');
    expect(offers(KEY_ORDER.place)).toBe('read');
    expect(offers(KEY_ORDER.in_sight)).toBe('use');
    expect(offers(null, true)).toBe('take');
    expect(offers(null)).toBeNull();
  });
});

describe('a long walk (M6.7)', () => {
  it('starts over 20 m and stays one until the character is there', () => {
    const walk = new LongWalk();
    const to = { x: 30, z: 0 };
    expect(walk.at({ x: 0, z: 0 }, null)).toBe(false);
    expect(walk.at({ x: 0, z: 0 }, to)).toBe(true);
    expect(walk.at({ x: 25, z: 0 }, to)).toBe(true);
    // Another place near by is a walk of its own.
    expect(walk.at({ x: 25, z: 0 }, { x: 35, z: 0 })).toBe(false);
    expect(walk.at({ x: 25, z: 0 }, null)).toBe(false);
  });
});

describe('the buttons of the right thumb (M6.7)', () => {
  let said: string[];
  let state: ActionBarState;
  let view: BarView | null;
  let root: FakeElement;
  let grid: TouchHooks;
  let destination: Ground | null;
  let offer: number | null;
  let says: { key: string; picture: 'talk' } | null;
  let now: number;
  let page: EventTarget;

  const button = (id: string) => find(root, byTestId(`touch-${id}`));
  const say = (patch: Partial<ActionBarState>) => {
    Object.assign(state, patch);
    view?.render(state);
  };
  const off = (id: string) => button(id).classList.contains('is-off');
  const look = () => grid.frame?.((now += 1000));

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    installFakeDocument();
    page = new EventTarget();
    vi.stubGlobal('window', page);
    said = [];
    state = initialActionBarState('melee');
    view = null;
    root = new FakeElement('section');
    destination = null;
    offer = null;
    says = null;
    now = 0;
    const services = new Map<unknown, unknown>([
      [
        PLAYER_ACTIONS,
        {
          attack: () => said.push('attack'),
          nextTarget: () => said.push('next'),
          takeOrTalk: () => said.push('take'),
          stop: () => said.push('stop'),
          destination: () => destination,
        },
      ],
      [DROPS, { mine: () => false }],
    ]);
    grid = actionGrid({
      t: (key: string) => key,
      me: { dead: false, pose: () => ({ x: 0, z: 0, heading: 0 }) },
      items: { loot: { nearestRadiusM: 12 } },
      keys: {
        taken: (order: number) => offer !== null && offer < order,
        says: () => says,
      },
      world: { setAllDropLabels: (on: boolean) => said.push(`labels ${on}`) },
      notice: (key: string) => said.push(key),
      use: (token: unknown) => services.get(token),
      hud: {
        element: root,
        combat: {
          addView(added: BarView) {
            view = added;
            added.render(state);
            return () => (view = null);
          },
        },
      },
    } as unknown as WorldContext);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('attack orders, and says why not when it cannot', () => {
    button('attack').click();
    say({ hasTarget: true, targetDead: true });
    button('attack').click();
    say({ attackable: true, targetDead: false });
    button('attack').click();
    button('next').click();
    expect(said).toEqual([
      'ui.action_bar.attack_no_target',
      'ui.action_bar.attack_target_dead',
      'attack',
      'next',
    ]);
  });

  it('attack shows that it runs and what is left of the global cooldown', () => {
    const sweep = find(root, byClass('round__sweep'));
    expect(sweep.hidden).toBe(true);
    say({ hasTarget: true, attackable: true, autoAttacking: true });
    expect(button('attack').classList.contains('is-on')).toBe(true);
    say({ gcd: { remainingMs: 500, totalMs: 1000 } });
    expect(sweep.hidden).toBe(false);
    say({ gcd: null });
    expect(sweep.hidden).toBe(true);
    say({ dead: true });
    expect(find(root, byTestId('touch-grid')).classList.contains('is-dead')).toBe(true);
  });

  it('take and stop come and go in their places', () => {
    look();
    expect([off('take'), off('stop')]).toEqual([true, true]);
    offer = KEY_ORDER.person;
    destination = { x: 40, z: 0 };
    look();
    expect([off('take'), off('stop')]).toEqual([false, false]);
    expect(button('take').textContent).toBe('ui.touch.talk');
    button('take').click();
    button('stop').click();
    expect(said).toEqual(['take', 'stop']);
    offer = null;
    destination = null;
    look();
    expect([off('take'), off('stop')]).toEqual([true, true]);
    // The fight is something to end, too.
    say({ hasTarget: true, attackable: true, autoAttacking: true });
    expect(off('stop')).toBe(false);
  });

  it('a button that is gone hides no name in the world (`ui/hud-occluders.ts` asks only for the attribute)', () => {
    const solid = () => ['take', 'stop'].map((id) => button(id).hasAttribute('data-hud-solid'));
    look();
    expect(solid()).toEqual([false, false]);
    offer = KEY_ORDER.person;
    destination = { x: 40, z: 0 };
    look();
    expect(solid()).toEqual([true, true]);
    offer = null;
    destination = null;
    look();
    expect(solid()).toEqual([false, false]);
    expect(button('attack').hasAttribute('data-hud-solid')).toBe(true);
  });

  it('a tap on a page that stood still is no hold, although the timer came first', () => {
    button('take').dispatch('pointerdown', { timeStamp: 1000 });
    vi.advanceTimersByTime(700);
    button('take').dispatch('pointerup', { timeStamp: 1080 });
    button('take').click();
    expect(said).toEqual(['labels true', 'labels false', 'take']);
  });

  it('take held shows the names of the drops for a while and takes nothing', () => {
    button('take').dispatch('pointerdown', { timeStamp: 0 });
    vi.advanceTimersByTime(400);
    button('take').dispatch('pointerup', { timeStamp: 405 });
    button('take').click();
    expect(said).toEqual(['labels true']);
    vi.advanceTimersByTime(LABELS_SHOWN_MS);
    expect(said).toEqual(['labels true', 'labels false']);
    button('take').dispatch('pointerdown', { timeStamp: 4000 });
    vi.advanceTimersByTime(60);
    button('take').dispatch('pointerup', { timeStamp: 4060 });
    button('take').click();
    expect(said.at(-1)).toBe('take');
  });

  it('a thing in the world may have a word of its own (H1)', () => {
    const word = () => find(button('take'), byClass('round__word')).textContent;
    offer = KEY_ORDER.place;
    look();
    expect(word()).toBe('ui.touch.read');
    says = { key: 'ui.touch.speak_to', picture: 'talk' };
    look();
    expect(word()).toBe('ui.touch.speak_to');
  });

  it('take held long beside a resting thumb takes nothing: that click comes before the finger is up', () => {
    button('take').dispatch('pointerdown', { timeStamp: 0 });
    vi.advanceTimersByTime(1400);
    button('take').click();
    button('take').dispatch('pointerup', { timeStamp: 1400 });
    expect(said).toEqual(['labels true']);
    button('take').dispatch('pointerdown', { timeStamp: 2000 });
    button('take').click();
    button('take').dispatch('pointerup', { timeStamp: 2050 });
    expect(said).toEqual(['labels true', 'take']);
  });

  it('a quick tap still shows its press', () => {
    const { classList } = button('attack');
    button('attack').dispatch('pointerdown');
    vi.advanceTimersByTime(20);
    button('attack').dispatch('pointerup');
    expect(classList.contains(DOWN_CLASS)).toBe(true);
    vi.advanceTimersByTime(PRESS_SHOWN_MS);
    expect(classList.contains(DOWN_CLASS)).toBe(false);
  });

  it('a finger that was never reported as lifted: the next one ends the press', () => {
    const { classList } = button('attack');
    button('attack').dispatch('pointerdown');
    vi.advanceTimersByTime(5000);
    expect(classList.contains(DOWN_CLASS)).toBe(true);
    page.dispatchEvent(Object.assign(new Event('pointerdown'), { isPrimary: false }));
    expect(classList.contains(DOWN_CLASS)).toBe(true);
    page.dispatchEvent(Object.assign(new Event('pointerdown'), { isPrimary: true }));
    expect(classList.contains(DOWN_CLASS)).toBe(false);
  });

  it('leaves nothing behind', () => {
    button('take').dispatch('pointerdown');
    vi.advanceTimersByTime(400);
    grid.dispose?.();
    expect(said).toEqual(['labels true', 'labels false']);
    expect([view, root.children.length, vi.getTimerCount()]).toEqual([null, 0, 0]);
  });
});
