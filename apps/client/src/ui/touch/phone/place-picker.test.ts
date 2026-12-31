/** „Na lištu“ on a phone, in the browser of the traces (no layout). */
import type { HotbarEntry } from '@ronnage/protocol';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TEST_SKILL_CATALOG } from '../../../skills/catalog';
import {
  closePage,
  dispatch,
  openPage,
  type Page,
  type TraceElement,
} from '../../../testing/fake-browser';
import { initialActionBarState, type ActionBarState } from '../../action-bar';
import type { BarView } from '../../combat-hud';
import {
  createPlacePicker,
  firstPage,
  pickerHint,
  QUIET_MS,
  type PlacePicker,
} from './place-picker';

const skill = (name: string): HotbarEntry => ({ type: 'skill', id: `skill.${name}` });
const BLOW = skill('heavy_blow');
const SKIN = skill('iron_skin');
const bar = (held: Record<number, HotbarEntry>, rest: HotbarEntry | null = null) =>
  Array.from({ length: 20 }, (_, slot) => held[slot] ?? rest);

let page: Page;
let state: ActionBarState;
let views: Set<BarView>;
let done: unknown[][];
let picker: PlacePicker;

beforeEach(() => {
  page = openPage({ now: new Date('2026-06-01T10:00:00Z') });
  views = new Set();
  done = [];
  state = {
    ...initialActionBarState('melee', 20),
    catalog: TEST_SKILL_CATALOG,
    level: 5,
    entries: bar({ 0: BLOW, 12: SKIN }),
  };
  picker = createPlacePicker({
    t: (key) => key,
    screen: page.hud as unknown as HTMLElement,
    combat: {
      addView(view) {
        views.add(view);
        view.render(state);
        return () => void views.delete(view);
      },
    },
    place: (slot, entry, name) => done.push(['place', slot, entry.id, name]),
    clear(slot) {
      done.push(['clear', slot]);
      state.entries = state.entries.map((held, at) => (at === slot ? null : held));
      for (const view of views) view.render(state);
    },
  });
});
afterEach(closePage);

const find = (selector: string) => page.hud.querySelector<TraceElement>(selector);
const place = (n: number) => find(`[data-testid="phone-place-${n}"]`)!;
const tap = (on: TraceElement) => dispatch(on, 'click', { detail: 1 });
const open = (entry: HotbarEntry) => {
  picker.open(entry);
  vi.advanceTimersByTime(QUIET_MS + 1);
};

it('begins where the thing lies, else where a place is free, and says what a tap will do', () => {
  const second = Object.fromEntries(Array.from({ length: 10 }, (_, slot) => [slot, SKIN]));
  expect(firstPage(bar({ 12: SKIN }), SKIN)).toBe(1);
  expect(firstPage(bar({ 0: BLOW }), SKIN)).toBe(0);
  expect(firstPage(bar(second), BLOW)).toBe(1);
  expect(firstPage(bar({}, SKIN), BLOW)).toBe(0);

  expect(pickerHint(bar({}), BLOW, false)).toBe('ui.phone_bar.hint_place');
  expect(pickerHint(bar({}, SKIN), BLOW, false)).toBe('ui.phone_bar.hint_full');
  expect(pickerHint(bar({ 3: BLOW }, SKIN), BLOW, false)).toBe('ui.phone_bar.hint_move');
  expect(pickerHint(bar({}, SKIN), BLOW, true)).toBe('ui.phone_bar.hint_clear');
});

it('a tap puts the thing on that place of the page that is shown, and the sheet is gone', () => {
  open(SKIN);
  expect(picker.isOpen).toBe(true);
  expect(place(3).classList.contains('is-own')).toBe(true);
  tap(find('.phone-place__page')!);
  expect(place(3).classList.contains('is-own')).toBe(false);
  tap(place(1));
  expect(done).toEqual([['place', 0, 'skill.iron_skin', 'skill.iron_skin.name']]);
  expect(picker.isOpen).toBe(false);
  expect(find('.phone-place')).toBeNull();
  expect(views.size).toBe(0);
});

it('„Uvolnit místo“ clears one place, a free one gives nothing, and the next tap places again', () => {
  open(SKIN);
  tap(find('.phone-place__page')!);
  tap(find('[data-testid="phone-place-clear"]')!);
  tap(place(2));
  expect(done).toEqual([]);
  tap(place(1));
  expect(done).toEqual([['clear', 0]]);
  expect(place(1).classList.contains('is-empty')).toBe(true);
  // The second tap of a quick pair does nothing.
  tap(place(1));
  expect(done).toHaveLength(1);
  vi.advanceTimersByTime(QUIET_MS + 1);
  tap(place(1));
  expect(done.at(-1)).toEqual(['place', 0, 'skill.iron_skin', 'skill.iron_skin.name']);
});

it('the tap that opened it places nothing, the cross and a tap beside it close it', () => {
  picker.open(BLOW);
  tap(place(4));
  expect(done).toEqual([]);
  expect(picker.isOpen).toBe(true);
  vi.advanceTimersByTime(QUIET_MS + 1);
  tap(find('.phone-place__close')!);
  expect(picker.isOpen).toBe(false);
  open(BLOW);
  tap(find('.overlay__scrim')!);
  expect(picker.isOpen).toBe(false);
  expect(done).toEqual([]);
});
