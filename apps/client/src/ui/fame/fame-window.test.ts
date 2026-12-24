/** M4.19: the window „Síň slávy“ on the fake document: one question, failure and retry, tabs, focus. */
import type { HallOfFameResponse } from '@ronnage/protocol';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { OverlayHost, OverlayOptions } from '../overlay';
import {
  byClass,
  byTestId,
  find,
  findAll,
  installFakeDocument,
  type FakeElement,
} from '../admin/test-dom';
import { openFameWindow } from './fame-window';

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
});
afterEach(() => void vi.unstubAllGlobals());

function setup(load: () => Promise<HallOfFameResponse>) {
  let opened: OverlayOptions | null = null;
  const overlays = {
    open: (options: OverlayOptions) => {
      opened = options;
      return { element: options.content, closed: false, close: () => options.onClose?.() };
    },
  } as unknown as OverlayHost;
  const handle = openFameWindow({ t: (key) => key, overlays, load, classColor: () => '#aa3322' });
  const root = (opened as OverlayOptions | null)?.content as unknown as FakeElement;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const rows = () => findAll(root, byClass('fame-row'));
  const tab = (id: string) => find(root, (node) => node.getAttribute('data-tab') === id);
  return { handle, root, settle, rows, tab };
}

it('asks once and shows the three boards of that answer', async () => {
  const load = vi.fn(() => Promise.resolve(ANSWER));
  const { root, settle, rows, tab } = setup(load);
  expect(root.textContent).toContain('ui.fame.loading');
  await settle();
  expect(rows()).toHaveLength(1);
  expect(rows()[0]?.classList.contains('is-own')).toBe(true);
  expect(findAll(root, byClass('wreath'))).toHaveLength(1);
  tab('quests').click();
  expect(rows()).toHaveLength(0);
  expect(find(root, byTestId('fame-own')).textContent).toBe('ui.fame.own_none_quests');
  tab('discoveries').click();
  expect(rows()).toHaveLength(1);
  expect(load).toHaveBeenCalledTimes(1);
});

it('a failure offers another try and leaves the focus in the window', async () => {
  const load = vi.fn<() => Promise<HallOfFameResponse>>().mockRejectedValueOnce(new Error('x'));
  load.mockResolvedValue(ANSWER);
  const { root, settle, rows, tab } = setup(load);
  await settle();
  const again = find(root, byClass('rl-btn'));
  again.focus();
  again.click();
  await settle();
  expect(rows()).toHaveLength(1);
  expect(root.contains(document.activeElement as unknown as FakeElement)).toBe(true);
  expect(tab('level').getAttribute('aria-selected')).toBe('true');
});

it('an answer after closing changes nothing', async () => {
  let answer: (value: HallOfFameResponse) => void = () => undefined;
  const { handle, settle, rows } = setup(() => new Promise((resolve) => (answer = resolve)));
  handle.close();
  answer(ANSWER);
  await settle();
  expect(rows()).toHaveLength(0);
});
