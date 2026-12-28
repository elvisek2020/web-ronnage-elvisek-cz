/** M4.19: the window „Síň slávy“ on the fake document: one question, failure and retry, tabs, focus, keys. */
import type { HallOfFameResponse } from '@ronnage/protocol';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  byClass,
  byTestId,
  FakeElement,
  find,
  findAll,
  installFakeDocument,
} from '../admin/test-dom';
import { createFameHud } from './fame-hud';

const row = { rank: 1, name: 'Vlasta', classId: 'class.warden', level: 4, xpPct: 30, quests: 0 };
const own = { ...row, discoveries: 2 };
const ANSWER: HallOfFameResponse = {
  ageS: 3,
  total: 1,
  boards: { level: [own], quests: [], discoveries: [own] },
  own: { level: own, quests: null, discoveries: own },
};

beforeEach(() => {
  installFakeDocument();
  vi.stubGlobal('HTMLOListElement', class {});
  vi.stubGlobal('Element', FakeElement);
  vi.stubGlobal(
    'HTMLElement',
    class {
      static [Symbol.hasInstance] = (node: unknown) => node instanceof FakeElement;
    },
  );
  // The keys go back to the page.
  Object.assign(FakeElement.prototype, { blur: () => new FakeElement('body').focus() });
});
afterEach(() => void vi.unstubAllGlobals());

function setup(load: () => Promise<HallOfFameResponse>, guest = false) {
  const slot = new FakeElement('body');
  const changed = vi.fn();
  const sounds = { open: vi.fn(), close: vi.fn() };
  let listener: ((event: unknown) => void) | null = null;
  let enabled = true;
  const hud = createFameHud({
    t: (key) => key,
    slot: slot as unknown as HTMLElement,
    load,
    guest,
    classColor: () => '#aa3322',
    sounds,
    changed,
    keysEnabled: () => enabled,
    keyTarget: {
      addEventListener: (_: string, run: unknown) => (listener = run as typeof listener),
      removeEventListener: () => (listener = null),
    },
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const rows = () => findAll(slot, byClass('fame-row'));
  const tab = (id: string) => find(slot, (node) => node.getAttribute('data-tab') === id);
  /** Presses a key on the focused element; true = nobody else sees it. */
  const press = (key: string): boolean => {
    let taken = false;
    listener?.({
      key,
      target: document.activeElement,
      preventDefault: () => undefined,
      stopImmediatePropagation: () => (taken = true),
    });
    return taken;
  };
  return {
    hud,
    slot,
    settle,
    rows,
    tab,
    press,
    changed,
    sounds,
    disable: () => (enabled = false),
    bound: () => listener !== null,
  };
}

it('asks once and shows the three boards of that answer', async () => {
  const load = vi.fn(() => Promise.resolve(ANSWER));
  const { hud, slot, settle, rows, tab } = setup(load);
  expect(load).not.toHaveBeenCalled();
  hud.open();
  hud.open();
  expect(slot.textContent).toContain('ui.fame.loading');
  await settle();
  expect(rows()).toHaveLength(1);
  expect(rows()[0]?.classList.contains('is-own')).toBe(true);
  expect(findAll(slot, byClass('wreath'))).toHaveLength(1);
  tab('quests').click();
  expect(rows()).toHaveLength(0);
  expect(find(slot, byTestId('fame-own')).textContent).toBe('ui.fame.own_none_quests');
  tab('discoveries').click();
  expect(rows()).toHaveLength(1);
  expect(load).toHaveBeenCalledTimes(1);
});

it('a failure offers another try and leaves the focus in the window', async () => {
  const load = vi.fn<() => Promise<HallOfFameResponse>>().mockRejectedValueOnce(new Error('x'));
  load.mockResolvedValue(ANSWER);
  const { hud, slot, settle, rows, tab } = setup(load);
  hud.open();
  await settle();
  const again = find(slot, byClass('rl-btn'));
  again.focus();
  again.click();
  await settle();
  expect(rows()).toHaveLength(1);
  expect(slot.contains(document.activeElement as unknown as FakeElement)).toBe(true);
  expect(tab('level').getAttribute('aria-selected')).toBe('true');
});

it('an answer after closing changes nothing, the next opening asks again', async () => {
  const answers: ((value: HallOfFameResponse) => void)[] = [];
  const { hud, slot, settle, rows, changed, sounds } = setup(
    () => new Promise((resolve) => void answers.push(resolve)),
  );
  hud.open();
  hud.close();
  hud.close();
  expect(changed.mock.calls).toEqual([[true], [false]]);
  expect(sounds.close).toHaveBeenCalledTimes(1);
  answers[0]?.(ANSWER);
  await settle();
  expect(slot.children).toHaveLength(0);
  hud.open();
  answers[1]?.(ANSWER);
  await settle();
  expect(rows()).toHaveLength(1);
});

it('takes its own keys only: the world keeps walking, the bar and the fight', async () => {
  const { hud, settle, press, tab, disable, bound } = setup(() => Promise.resolve(ANSWER));
  expect(press('ArrowRight')).toBe(false);
  hud.open();
  await settle();
  expect(document.activeElement).toBe(tab('level'));
  for (const key of ['w', 'a', '1', '0', 'f', 'e', 'Escape']) expect(press(key), key).toBe(false);
  expect(press('ArrowRight')).toBe(true);
  expect(tab('quests').getAttribute('aria-selected')).toBe('true');
  // Without a focused button Space is the key of the world again.
  (document.activeElement as HTMLElement).blur();
  expect(press(' ')).toBe(false);
  disable();
  expect(press('ArrowRight')).toBe(false);
  hud.destroy();
  expect(hud.isOpen).toBe(false);
  expect(bound()).toBe(false);
});

it('G1: a guest reads the names, and why his own is not among them', async () => {
  const load = vi.fn(() => Promise.resolve({ ...ANSWER, own: null }));
  const { hud, slot, settle, rows, tab } = setup(load, true);
  hud.open();
  await settle();
  expect(load).toHaveBeenCalledTimes(1);
  expect(rows().length).toBeGreaterThan(0);
  for (const board of ['level', 'quests', 'discoveries'] as const) {
    tab(board).click();
    await settle();
    expect(slot.textContent).toContain('ui.guest.fame');
    expect(slot.textContent).not.toContain('ui.fame.own_none');
  }
});
