import { readFileSync } from 'node:fs';
import type { HotbarEntry } from '@ronnage/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTranslator } from '../i18n/translator';
import type { PageTurn } from '../skills/bar-pages';
import { TEST_SKILL_CATALOG } from '../skills/catalog';
import {
  actionBarModel,
  createActionBar,
  initialActionBarState,
  slotTooltipText,
  type ActionBarState,
} from './action-bar';
import { byTag, findAll, installFakeDocument, type FakeElement } from './admin/test-dom';
import { skillArt } from './art-icon';
import type { DragLayer, DragPayload, DragSource, DropTarget } from './drag';
import { CARRIED_SHOWN_MS, CARRY_MS, dotState, placeText } from './hotbar-pages';

const t = (key: string, params?: object) =>
  params ? `${key}(${Object.values(params).join(',')})` : key;
const skill = (id: string): HotbarEntry => ({ type: 'skill', id: `skill.${id}` });
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];

/** Blow on 1, iron skin on 2; on the second page the battle cry on 1 and a spark on 0. */
const ENTRIES = Array.from({ length: 20 }, (_, place): HotbarEntry | null => {
  const on: Record<number, string> = {
    0: 'heavy_blow',
    1: 'iron_skin',
    10: 'battle_cry',
    19: 'spark_rune',
  };
  return on[place] ? skill(on[place]) : null;
});

/** Remembers what is a source and a target; `current` = what is carried. */
class DragDouble implements DragLayer {
  readonly sources = new Map<unknown, DragSource>();
  readonly targets = new Map<unknown, DropTarget>();
  current: DragPayload | null = null;
  source(element: HTMLElement, source: DragSource) {
    this.sources.set(element, source);
    return () => {};
  }
  target(element: HTMLElement, target: DropTarget) {
    this.targets.set(element, target);
    return () => {};
  }
  cancel() {}
  destroy() {}
}

function setup(patch: Partial<ActionBarState> = {}) {
  const drag = new DragDouble();
  const done: string[] = [];
  const state: ActionBarState = {
    ...initialActionBarState('melee', 20),
    catalog: TEST_SKILL_CATALOG,
    entries: ENTRIES,
    slotKeys: KEYS,
    pageKey: 'Shift',
    level: 5,
    hasTarget: true,
    attackable: true,
    mp: 100,
    turnPage: (page, how: PageTurn) => {
      done.push(`${how} ${page}`);
      if (how === 'drop') return;
      state.page = page;
      bar.render(state);
    },
    ...patch,
  };
  const bar = createActionBar({
    t,
    drag,
    slots: 20,
    activate: (place) => done.push(`use ${place}`),
    clear: (place) => done.push(`clear ${place}`),
    drop: (place, payload) => done.push(`drop ${payload.fromSlot} on ${place}`),
  });
  const show = (next: Partial<ActionBarState>) => bar.render(Object.assign(state, next));
  bar.render(state);
  const element = bar.element as unknown as FakeElement;
  const slot = (key: number) => bar.slot(key + 1) as unknown as FakeElement;
  const button = element.querySelector('[data-testid="bar-page"]');
  if (!button) throw new Error('no switch');
  const dots = () => element.querySelector('.bar-dots')?.children.map((dot) => dot.dataset.state);
  return { bar, drag, done, state, show, element, slot, button, dots };
}

beforeEach(() => {
  vi.useFakeTimers();
  installFakeDocument();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** What an icon looks like: every path of its drawing. */
const drawing = (node: HTMLElement | undefined): string =>
  node === undefined
    ? ''
    : findAll(node as unknown as FakeElement, byTag('path'))
        .map((path) => path.getAttribute('d'))
        .join(' ');

describe('a bar with two pages', () => {
  it('has ten slots; the page changes what lies in them, never how many there are', () => {
    const { show, slot, element } = setup();
    const names = () => [0, 1, 9].map((key) => slot(key).getAttribute('data-skill'));
    expect(names()).toEqual(['skill.heavy_blow', 'skill.iron_skin', null]);
    const before = element.children.length;
    show({ page: 1 });
    expect(names()).toEqual(['skill.battle_cry', null, 'skill.spark_rune']);
    expect(element.children.length).toBe(before);
    expect(element.dataset.page).toBe('2');
  });

  it('a turn of the page builds no picture and asks for none', () => {
    const { show } = setup();
    const built = vi.spyOn(document, 'createElement');
    show({ page: 1 });
    show({ page: 0 });
    expect(built).not.toHaveBeenCalled();
  });

  it('a click, the right button and a drop name the place on the whole bar', () => {
    const { show, slot, done, drag } = setup({ page: 1 });
    slot(0).dispatch('click', { timeStamp: 10 });
    slot(0).dispatch('contextmenu', { pointerType: 'mouse' } as object);
    const target = drag.targets.get(slot(3));
    expect(target?.accepts({ entry: skill('heavy_blow'), fromSlot: 13 })).toBe(false);
    expect(target?.accepts({ entry: skill('heavy_blow'), fromSlot: 3 })).toBe(true);
    target?.drop({ entry: skill('heavy_blow'), fromSlot: 3 });
    expect(done).toEqual(['use 10', 'clear 10', 'drop 3 on 13']);
    show({ page: 0 });
    slot(0).dispatch('click', { timeStamp: 20 });
    expect(done.at(-1)).toBe('use 0');
  });

  it('Shift let go between the press and the click: what was pressed is used', () => {
    const { show, slot, done } = setup({ page: 1 });
    slot(0).dispatch('pointerdown', { timeStamp: 100 });
    show({ page: 0 });
    slot(0).dispatch('click', { timeStamp: 180 });
    // The press counts once and not for long.
    slot(0).dispatch('click', { timeStamp: 190 });
    slot(9).dispatch('pointerdown', { timeStamp: 200 });
    slot(9).dispatch('click', { timeStamp: 9000 });
    expect(done).toEqual(['use 10', 'use 0']);
  });

  it('the right button clears what it was pressed on (Windows tells of it when it is let go)', () => {
    const { show, slot, done } = setup({ page: 1 });
    slot(0).dispatch('pointerdown', { timeStamp: 100 });
    show({ page: 0 });
    slot(0).dispatch('contextmenu', { pointerType: 'mouse', timeStamp: 220 } as object);
    // Pressed on an empty place, a skill lies there by now: nothing is lost.
    show({ page: 1 });
    slot(1).dispatch('pointerdown', { timeStamp: 300 });
    show({ page: 0 });
    slot(1).dispatch('contextmenu', { pointerType: 'mouse', timeStamp: 420 } as object);
    expect(done).toEqual(['clear 10']);
  });

  it('the page turned back while a finger rested on a place: what was pressed is carried', () => {
    const { show, slot, drag, done, element } = setup({ page: 1 });
    const box = { left: 0, right: 500, top: 0, bottom: 60 };
    Object.assign(element, { getBoundingClientRect: () => box });
    const source = drag.sources.get(slot(0));
    slot(0).dispatch('pointerdown', { timeStamp: 100 });
    show({ page: 0 });
    expect(source?.payload()).toEqual({ entry: skill('battle_cry'), fromSlot: 10 });
    expect(drawing(source?.picture())).toBe(drawing(skillArt('skill.battle_cry', 'shout')));
    expect(drawing(source?.picture())).not.toBe(drawing(skillArt('skill.heavy_blow', 'strike')));
    source?.droppedOutside?.({ entry: null }, { x: 5000, y: 5000 });
    expect(done.at(-1)).toBe('clear 10');
  });

  it('the thing taken from one page is that thing on the other one, too', () => {
    const { show, slot, drag } = setup();
    const source = drag.sources.get(slot(1));
    const payload = source?.payload() ?? null;
    expect(payload).toEqual({ entry: skill('iron_skin'), fromSlot: 1 });
    drag.current = payload;
    show({ page: 1 });
    expect(slot(1).classList.contains('drag-source--lifted')).toBe(false);
    show({ page: 0 });
    expect(slot(1).classList.contains('drag-source--lifted')).toBe(true);
  });

  it('the tooltip of the second page names both keys', () => {
    const { state } = setup();
    const line = (place: number) => {
      const model = actionBarModel(state)[place];
      if (!model) throw new Error('no place');
      return slotTooltipText(model, TEST_SKILL_CATALOG, t, state.pageKey).split('\n')[0];
    };
    expect(line(0)).toBe('ui.skills.slot_skill_hint(1,skill.heavy_blow.name)');
    expect(line(10)).toBe(
      'ui.skills.slot_skill_hint(ui.skillbar.keys(Shift,1),skill.battle_cry.name)',
    );
  });

  it('a bar of ten places has no switch and no dots', () => {
    const bar = createActionBar({ t, activate: () => {} });
    bar.render({ ...initialActionBarState('melee'), page: 1 });
    const element = bar.element as unknown as FakeElement;
    expect(element.children).toHaveLength(10);
    expect(element.dataset.page).toBeUndefined();
  });

  it('places the content does not have are not there', () => {
    const bar = createActionBar({ t, activate: () => {}, slots: 12 });
    const state = { ...initialActionBarState('melee', 12), page: 1 };
    bar.render(state);
    const beyond = (key: number) =>
      (bar.slot(key) as unknown as FakeElement).classList.contains('action-slot--beyond');
    expect([1, 2, 3, 10].map(beyond)).toEqual([false, false, true, true]);
  });
});

describe('the dots of the other page', () => {
  it('tell what lies there and whether it is ready', () => {
    const { dots, show } = setup();
    const empty = Array<string>(8).fill('empty');
    expect(dots()).toEqual(['ready', ...empty, 'ready']);
    show({ cooldowns: { 'skill.battle_cry': { remainingMs: 4000, totalMs: 18_000 } } });
    expect(dots()?.[0]).toBe('waits');
    show({ cooldowns: {}, mp: 9 });
    expect(dots()?.[0]).toBe('waits');
    show({ mp: 100, page: 1 });
    expect(dots()).toEqual(['ready', 'ready', ...empty]);
  });

  it('light up, with the switch, when their moment has come', () => {
    const { dots, show, button } = setup();
    show({ calls: ['skill.battle_cry'] });
    expect(dots()?.[0]).toBe('calls');
    expect(button.classList.contains('bar-page--calls')).toBe(true);
    // On the page that is shown the slot calls itself.
    show({ page: 1 });
    expect(button.classList.contains('bar-page--calls')).toBe(false);
  });

  it('an interrupt on both pages calls once, on the page one sees', () => {
    const { slot, dots, show, button } = setup();
    const bar = (places: Record<number, ReturnType<typeof skill>>) =>
      Array.from({ length: 20 }, (_, i) => places[i] ?? null);
    const cry = skill('battle_cry');
    show({ entries: bar({ 0: cry, 10: cry }), calls: ['skill.battle_cry'] });
    expect(slot(0).classList.contains('action-slot--calls')).toBe(true);
    // The dot stands right over that place: it makes room for the sign.
    expect(dots()?.[0]).toBe('empty');
    expect(button.classList.contains('bar-page--calls')).toBe(false);
    show({ entries: bar({ 0: cry, 10: skill('iron_skin'), 14: cry }) });
    expect([dots()?.[0], dots()?.[4]]).toEqual(['empty', 'ready']);
    show({ calls: [] });
    expect([dots()?.[0], dots()?.[4]]).toEqual(['ready', 'ready']);
  });

  it('the common cooldown and a missing target leave a dot bright: the page would flicker', () => {
    const { state } = setup();
    const model = actionBarModel({
      ...state,
      gcd: { remainingMs: 500, totalMs: 1000 },
      attackable: false,
      hasTarget: false,
    })[19];
    expect(model && dotState(model)).toBe('ready');
  });
});

describe('the switch', () => {
  it('turns the page and keeps it; a mouse on the lit half keeps the page it sees', () => {
    const { button, done } = setup();
    const [one, two] = button.children;
    // Safari says „mouse“ in every click, only the press tells a finger.
    const press = (pointerType: string, target: FakeElement | undefined) => {
      button.dispatch('pointerdown', { pointerType } as object);
      button.dispatch('click', { pointerType: 'mouse', target } as object);
    };
    press('mouse', one);
    press('mouse', two);
    // Beside a held Shift the page it shows stays.
    press('mouse', two);
    press('touch', two);
    press('touch', two);
    expect(done).toEqual(['keep 0', 'keep 1', 'keep 1', 'keep 0', 'keep 1']);
    expect(button.getAttribute('aria-pressed')).toBe('true');
  });

  it('something carried that rests over it turns the page until the drag is over', () => {
    const { button, done, drag } = setup();
    const target = drag.targets.get(button);
    expect(target?.accepts({ entry: skill('heavy_blow') })).toBe(true);
    expect(target?.accepts({ entry: null, fromBag: 'bag:1' })).toBe(false);
    target?.over(true);
    vi.advanceTimersByTime(CARRY_MS - 1);
    target?.over(false);
    vi.advanceTimersByTime(CARRY_MS);
    expect(done).toEqual([]);
    target?.over(true);
    vi.advanceTimersByTime(CARRY_MS);
    expect(done).toEqual(['carry 1']);
    target?.over(false);
    target?.ended?.();
    // For a moment one sees where it lies.
    vi.advanceTimersByTime(CARRIED_SHOWN_MS - 1);
    expect(done).toEqual(['carry 1']);
    vi.advanceTimersByTime(1);
    expect(done).toEqual(['carry 1', 'drop 1']);
  });

  it('the page waits for a second thing that is carried meanwhile', () => {
    const { button, done, drag } = setup();
    const target = drag.targets.get(button);
    target?.over(true);
    vi.advanceTimersByTime(CARRY_MS);
    target?.ended?.();
    drag.current = { entry: skill('battle_cry'), fromSlot: 10 };
    vi.advanceTimersByTime(CARRIED_SHOWN_MS);
    expect(done).toEqual(['carry 1']);
    drag.current = null;
    target?.ended?.();
    vi.advanceTimersByTime(CARRIED_SHOWN_MS);
    expect(done).toEqual(['carry 1', 'drop 1']);
  });

  it('the page stays while the hand is on the bar for the next thing: it would land on the other page', () => {
    const { button, done, drag, slot } = setup();
    const target = drag.targets.get(button);
    target?.over(true);
    vi.advanceTimersByTime(CARRY_MS);
    target?.ended?.();
    vi.advanceTimersByTime(CARRIED_SHOWN_MS - 100);
    // A finger rests half a second before it lifts something.
    slot(0).dispatch('pointerdown', { timeStamp: 100 });
    vi.advanceTimersByTime(550);
    expect(done).toEqual(['carry 1']);
    drag.current = { entry: skill('battle_cry'), fromSlot: 10 };
    vi.advanceTimersByTime(2000);
    drag.current = null;
    target?.ended?.();
    vi.advanceTimersByTime(CARRIED_SHOWN_MS);
    expect(done).toEqual(['carry 1', 'drop 1']);
  });

  it('let go on it: nothing changes', () => {
    const { button, done, drag } = setup();
    const target = drag.targets.get(button);
    target?.over(true);
    target?.drop({ entry: skill('heavy_blow'), fromSlot: 0 });
    target?.over(false);
    target?.ended?.();
    vi.advanceTimersByTime(5000);
    expect(done).toEqual([]);
  });
});

describe('the real texts (cs.skillbar.yaml, cs.touch.yaml)', () => {
  const block = (file: string, line: RegExp) => {
    const source = readFileSync(
      new URL(`../../../../content/i18n/${file}`, import.meta.url),
      'utf8',
    );
    return Object.fromEntries(
      [...source.matchAll(line)].map(([, key = '', quoted, plain]) => [key, quoted ?? plain ?? '']),
    );
  };
  const own = Object.fromEntries(
    Object.entries(block('cs.skillbar.yaml', /^ {2}(\w+): (?:'(.*)'|(.*))$/gm)).map(
      ([key, text]) => [`ui.skillbar.${key}`, text],
    ),
  );
  const keyboard = createTranslator('cs', own);
  const fingers = createTranslator('cs', {
    ...own,
    ...block('cs.touch.yaml', /^touch\.(ui\.skillbar\.\w+): (?:'(.*)'|(.*))$/gm),
  });
  const say = (key: string, params: Record<string, string | number>, by = keyboard) =>
    by(`ui.skillbar.${key}`, params).replaceAll('\u00a0', ' ');
  const where = (place: number, by = keyboard, page: string | null = 'Shift') =>
    placeText(by, place, { slots: KEYS, page }).replaceAll('\u00a0', ' ');

  it('say where a new skill lies', () => {
    expect([5, 10, 19].map((place) => where(place))).toEqual([
      'klávesa 6',
      'Shift + 1',
      'Shift + 0',
    ]);
    expect(where(10, keyboard, null)).toBe('1. místo na 2. stránce');
    expect([where(5, fingers), where(10, fingers)]).toEqual(['6. místo', '1. místo na 2. stránce']);
    const one = say('arrived_one', { name: 'Úder štítem', where: where(10) });
    expect(say('arrived', { count: 1, list: one })).toBe(
      'Nová dovednost na liště: Úder štítem (Shift + 1)',
    );
    expect(say('arrived', { count: 2, list: 'A, B' })).toBe('2 nové dovednosti na liště: A, B');
    expect(say('no_room', { count: 1, names: 'A' })).toBe(
      'Na liště teď není místo pro novou dovednost: A. Najdeš ji v knize dovedností.',
    );
  });

  it('describe the new kinds of effects', () => {
    expect(say('effect_cleanse', { what: 'both', kept: 'yes', seconds: 4 })).toBe(
      'Zbaví tě znehybnění i zpomalení a 4 s tě před tím chrání',
    );
    expect(say('effect_shield', { seconds: 8, power: 20, scaling: 60, stat: 'pdef' })).toBe(
      'Štít na 8 s zachytí poškození 20 + 60 % obrany',
    );
    expect(say('area', { shape: 'cone', meters: 3.5, count: 4 })).toBe(
      'Zasáhne nejvýš 4 tvory před tebou do 3,5 m: vybraný cíl a ty, kteří už bojují',
    );
    expect(say('ground', { shape: 'line', meters: 14, width: 3, inner: 0 })).toBe(
      'Zasáhne na zemi pruh dlouhý 14 m a široký 3 m',
    );
    expect(say('guide', { how: 'key', page_key: 'Shift' })).toBe(
      'Lišta má dvě stránky. Druhou ukáže podržená klávesa Shift nebo přepínač 1 | 2 na jejím pravém konci.',
    );
    expect(say('guide', { how: 'switch', page_key: '' })).toBe(
      'Lišta má dvě stránky. Druhou ukáže přepínač 1 | 2 na jejím pravém konci.',
    );
  });
});

it('where a place is: by its keys, or by its number', () => {
  const where = (place: number, page: string | null = 'Shift', slots: (string | null)[] = KEYS) =>
    placeText(t, place, { slots, page });
  expect(where(5)).toBe('ui.skillbar.place(first,key,6,6,Shift)');
  expect(where(10)).toBe('ui.skillbar.place(second,key,1,1,Shift)');
  expect(where(10, null)).toBe('ui.skillbar.place(second,number,1,1,)');
  expect(where(5, 'Shift', [])).toBe('ui.skillbar.place(first,number,6,,Shift)');
});
