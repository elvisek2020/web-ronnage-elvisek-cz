/** Three skills under the right thumb, in the browser of the traces (no layout: `tools/touch-check` shows how it looks). */
import type { SkillCatalog, SkillCatalogEntry } from '@ronnage/content-schema';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TEST_BRANCH_GUIDE } from '../../answers/answers-fixture';
import { BranchStore } from '../../answers/branch-store';
import { ANSWERS } from '../../features/answers/public';
import { SKILLS } from '../../features/skills/public';
import type { WorldContext } from '../../host/context';
import { DEVICE_STORAGE } from '../../host/tokens';
import {
  closePage,
  dispatch,
  openPage,
  type Page,
  type TraceElement,
} from '../../testing/fake-browser';
import { initialActionBarState, type ActionBarState } from '../action-bar';
import type { BarView } from '../combat-hud';
import { HOLD_MS } from '../drag/contracts';
import type { TouchHooks } from './part';
import { bindSecondFinger } from './second-finger';
import { skillButtons } from './skill-buttons';
import { cardPlace } from './skill-card';

const LEVELS: Record<string, number> = {
  ...{ heavy_blow: 1, iron_skin: 1, battle_cry: 3, hamstring: 5, shield_knock: 10 },
  ...{ charge: 16, brace: 20, open_wound: 20, thrown_shield: 20, come_here: 20 },
};
const entry = (name: string): SkillCatalogEntry => ({
  ...{ id: `skill.${name}`, nameKey: `${name}.name`, descKey: `${name}.desc`, icon: 'strike' },
  ...{ vfx: 'physical', levelRequired: LEVELS[name] ?? 1, mpCost: 6, cooldownS: 6, castTimeS: 0 },
  ...{ rangeM: 0, target: 'self', effects: [] },
});
const id = (name: string) => `skill.${name}`;
const CATALOG: SkillCatalog = {
  gcdS: 1,
  hotbarSlots: 20,
  skills: Object.fromEntries(Object.keys(LEVELS).map((name) => [id(name), entry(name)])),
  classes: {
    'class.warden': [
      'heavy_blow',
      'iron_skin',
      'battle_cry',
      'hamstring',
      'shield_knock',
      'charge',
    ].map(id),
  },
  thumb: {
    'class.warden': [['heavy_blow'], ['shield_knock', 'hamstring'], ['iron_skin']].map((row) =>
      row.map(id),
    ),
  },
};

let page: Page;
let state: ActionBarState;
let view: BarView | null;
let part: TouchHooks;
let branches: BranchStore;
let used: string[];
let records: Map<string, string>;

const start = (character = 'one') => {
  branches = new BranchStore(TEST_BRANCH_GUIDE, 'class.warden');
  state = {
    ...initialActionBarState('melee'),
    catalog: CATALOG,
    level: 1,
    formOf: (place) => branches.formOf(place),
  };
  const services = new Map<unknown, unknown>([
    [ANSWERS, branches],
    [SKILLS, { catalog: CATALOG, use: (skillId: string) => used.push(skillId) }],
    [
      DEVICE_STORAGE,
      {
        getItem: (key: string) => records.get(key) ?? null,
        setItem: (key: string, value: string) => void records.set(key, value),
      },
    ],
  ]);
  part = skillButtons({
    t: (key: string) => key,
    character: { id: character, classId: 'class.warden' },
    use: (token: unknown) => services.get(token),
    hud: {
      element: page.hud,
      combat: {
        addView(added: BarView) {
          view = added;
          added.render(state);
          return () => (view = null);
        },
      },
    },
  } as unknown as WorldContext);
};
const say = (patch: Partial<ActionBarState>) => view!.render(Object.assign(state, patch));
const round = (place: number) =>
  page.hud.querySelector<TraceElement>(`[data-testid="touch-skill-${place}"]`)!;
/** What lies there, null = no button. */
const row = () =>
  [1, 2, 3].map((place) =>
    round(place).classList.contains('is-off')
      ? null
      : (
          round(place).getAttribute('data-form') ?? round(place).getAttribute('data-skill')
        )?.replace('skill.', ''),
  );
const card = () => page.hud.querySelector<TraceElement>('.skill-card');
const chip = (name: string) =>
  card()?.querySelector<TraceElement>(`[data-skill="${id(name)}"]`) ?? null;
const finger = (type: string, on: TraceElement, pointerId = 1) =>
  dispatch(on, type, {
    pointerType: 'touch',
    pointerId,
    isPrimary: pointerId === 1,
    clientX: 500,
    clientY: 500,
  });
const click = (on: TraceElement) => dispatch(on, 'click', { isTrusted: true, detail: 1 });
const tap = (on: TraceElement) => {
  finger('pointerdown', on);
  vi.advanceTimersByTime(60);
  finger('pointerup', on);
  click(on);
};
const hold = (place: number) => {
  finger('pointerdown', round(place));
  vi.advanceTimersByTime(HOLD_MS + 50);
  finger('pointerup', round(place));
  click(round(place));
  vi.advanceTimersByTime(600);
};

beforeEach(() => {
  page = openPage({ now: new Date('2026-06-01T10:00:00Z') });
  used = [];
  records = new Map();
  bindSecondFinger({ hud: page.hud as unknown as HTMLElement, t: (key) => key, view: null });
  start();
});
afterEach(closePage);

it('a place without a known skill has no button, a new skill comes by itself and shines until it is used', () => {
  expect(row()).toEqual(['heavy_blow', null, 'iron_skin']);
  expect(round(2).hasAttribute('data-hud-solid')).toBe(false);
  say({ level: 5 });
  expect(row()).toEqual(['heavy_blow', 'hamstring', 'iron_skin']);
  const shines = () => [1, 2, 3].map((place) => round(place).classList.contains('is-fresh'));
  expect(shines()).toEqual([false, true, false]);
  tap(round(2));
  expect(used).toEqual(['skill.hamstring']);
  expect(shines()).toEqual([false, false, false]);
  say({ level: 10 });
  expect(shines()).toEqual([false, true, false]);
  vi.advanceTimersByTime(12_000);
  expect(shines()).toEqual([false, false, false]);
});

it('shows what its place on the bar shows, and a tap says why not', () => {
  const has = (name: string) => round(1).classList.contains(name);
  say({ cooldowns: { 'skill.heavy_blow': { remainingMs: 2400, totalMs: 6000 } }, mp: 2 });
  expect(round(1).querySelector<TraceElement>('.round__seconds')?.textContent).toBe('3');
  expect(has('is-dry')).toBe(true);
  tap(round(1));
  expect(used).toEqual(['skill.heavy_blow']);
  say({ casting: 'skill.heavy_blow', cooldowns: {} });
  expect(has('is-on')).toBe(true);
  expect(round(3).getAttribute('aria-disabled')).toBe('true');
  say({ casting: null, approaching: 'skill.heavy_blow' });
  expect(has('is-on')).toBe(true);
  say({ approaching: null, waits: ['skill.heavy_blow'], calls: [] });
  expect(has('is-waiting')).toBe(true);
  say({ waits: [], calls: ['skill.heavy_blow'] });
  expect(has('is-called')).toBe(true);
});

it('held it uses nothing and says what it does; a tap on another skill puts that one there', () => {
  say({ level: 16 });
  hold(1);
  expect(used).toEqual([]);
  expect(card()?.textContent).toContain('heavy_blow.desc');
  expect(chip('heavy_blow')).toBeNull();
  click(chip('charge')!);
  expect(card()).toBeNull();
  expect(row()).toEqual(['charge', 'shield_knock', 'iron_skin']);
  tap(round(1));
  expect(used).toEqual(['skill.charge']);
  // One that lies on another place changes with it.
  hold(3);
  click(chip('charge')!);
  expect(row()).toEqual(['iron_skin', 'shield_knock', 'charge']);
  // After a reload it is there, another character has its own.
  part.dispose?.();
  start();
  say({ level: 16 });
  expect(row()).toEqual(['iron_skin', 'shield_knock', 'charge']);
  part.dispose?.();
  start('two');
  say({ level: 16 });
  expect(row()).toEqual(['heavy_blow', 'shield_knock', 'iron_skin']);
});

it('the finger may slide on to another skill and let go there', () => {
  say({ level: 16 });
  finger('pointerdown', round(1));
  vi.advanceTimersByTime(HOLD_MS);
  const other = chip('charge')!;
  other.getBoundingClientRect = () =>
    ({ left: 490, right: 510, top: 490, bottom: 510 }) as ReturnType<
      TraceElement['getBoundingClientRect']
    >;
  finger('pointermove', round(1));
  expect(other.classList.contains('is-over')).toBe(true);
  expect(card()?.querySelector<TraceElement>('.skill-card__about')?.textContent).toContain(
    'charge.desc',
  );
  finger('pointerup', round(1));
  click(round(1));
  expect(used).toEqual([]);
  expect(card()).toBeNull();
  expect(row()[0]).toBe('charge');
});

it('a tap on a page that stood still is a tap; a hold is one also when Safari gives both ends the same time', () => {
  const at = (type: string, timeStamp: number) =>
    dispatch(round(1), type, { pointerType: 'touch', pointerId: 1, isPrimary: true, timeStamp });
  at('pointerdown', 1000);
  vi.advanceTimersByTime(HOLD_MS);
  at('pointerup', 1080);
  click(round(1));
  expect([card(), used]).toEqual([null, ['skill.heavy_blow']]);
  at('pointerdown', 5000);
  vi.advanceTimersByTime(HOLD_MS + 400);
  at('pointerup', 5000);
  click(round(1));
  expect(card()).not.toBeNull();
  expect(used).toHaveLength(1);
});

it('a hold is one also when the page stood still and hears of its end before its own timer', () => {
  const at = (type: string, timeStamp: number, pointerId = 1) =>
    dispatch(round(1), type, {
      ...{ pointerType: 'touch', pointerId, isPrimary: pointerId === 1, timeStamp },
      ...{ clientX: 500, clientY: 500 },
    });
  at('pointerdown', 1000);
  at('pointerup', 1000 + HOLD_MS);
  click(round(1));
  expect(card()).not.toBeNull();
  // The timer that was too late opens nothing anew.
  vi.advanceTimersByTime(HOLD_MS + 600);
  finger('pointerdown', page.canvas);
  expect(card()).toBeNull();
  // Beside a thumb on the stick, where the page itself presses the button.
  at('pointerdown', 9000, 2);
  at('pointerup', 9000 + 2 * HOLD_MS, 2);
  expect([card() === null, used]).toEqual([false, []]);
});

it('held beside a thumb that rests on the stick it uses nothing either', () => {
  finger('pointerdown', page.canvas);
  finger('pointerdown', round(1), 2);
  vi.advanceTimersByTime(HOLD_MS + 50);
  finger('pointerup', round(1), 2);
  expect(used).toEqual([]);
  expect(card()).not.toBeNull();
  // The next press closes the card and is a press.
  finger('pointerdown', round(3), 2);
  expect(card()).toBeNull();
  vi.advanceTimersByTime(60);
  finger('pointerup', round(3), 2);
  expect(used).toEqual(['skill.iron_skin']);
});

it('an answer that was there already has the first place, one that comes now moves nothing', () => {
  say({ level: 20 });
  branches.tell({ answer: 'stay', rank: 1, again: true });
  expect(row()).toEqual(['brace', 'shield_knock', 'heavy_blow']);
  // Given back, and lent in the middle of the game: the button changes where it lies.
  branches.tell({ answer: null, rank: 0 });
  expect(row()).toEqual(['heavy_blow', 'shield_knock', 'iron_skin']);
  branches.tell({ answer: null, rank: 0, lent: { answer: 'go', rank: 2, by: 'trial' } });
  expect(row()).toEqual(['heavy_blow', 'thrown_shield', 'open_wound']);
  // So it stays, also after a reload.
  part.dispose?.();
  start();
  say({ level: 20 });
  branches.tell({ answer: 'go', rank: 2, again: true });
  expect(row()).toEqual(['heavy_blow', 'thrown_shield', 'open_wound']);
});

it('with an answer a choice changes the circle that was held and no other', () => {
  say({ level: 20 });
  branches.tell({ answer: 'stay', rank: 1, again: true });
  expect(row()).toEqual(['brace', 'shield_knock', 'heavy_blow']);
  hold(1);
  click(chip('battle_cry')!);
  expect(row()).toEqual(['battle_cry', 'shield_knock', 'heavy_blow']);
  hold(3);
  click(chip('iron_skin')!);
  expect(row()).toEqual(['battle_cry', 'shield_knock', 'brace']);
});

it('the dead have none, and nothing is left behind', () => {
  hold(1);
  say({ dead: true });
  expect(card()).toBeNull();
  expect(
    page.hud.querySelector<TraceElement>('.touch-grid--skills')?.classList.contains('is-dead'),
  ).toBe(true);
  say({ dead: false });
  hold(1);
  part.dispose?.();
  expect(view).toBeNull();
  expect(page.hud.children).toHaveLength(0);
});

it('the card stands over the button, on a low page left of it, and always on the page', () => {
  const size = { width: 420, height: 330 };
  const wide = { width: 1373, height: 869 };
  const button = { left: 1088, top: 602, right: 1165, bottom: 679 };
  expect(cardPlace(button, size, wide)).toEqual({ x: 753, y: 258 });
  const high = { left: 1200, top: 200, right: 1277, bottom: 277 };
  expect(cardPlace(high, size, wide)).toEqual({ x: 766, y: 73.5 });
  expect(cardPlace(high, size, { width: 700, height: 340 })).toEqual({ x: 272, y: 8 });
});
