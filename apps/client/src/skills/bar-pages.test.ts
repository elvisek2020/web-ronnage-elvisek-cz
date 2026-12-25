import { afterEach, describe, expect, it } from 'vitest';
import {
  BarPages,
  keyOfPlace,
  pageOfPlace,
  pagesOf,
  placeOf,
  secondPageLevel,
  secondPageNeeded,
  setSecondPageNeeded,
} from './bar-pages';
import { TEST_SKILL_CATALOG } from './catalog';

describe('places of a bar with pages', () => {
  it('place = page × 10 + key', () => {
    expect([placeOf(0, 9), placeOf(1, 0), placeOf(1, 9)]).toEqual([9, 10, 19]);
    for (const place of [0, 9, 10, 19]) {
      expect(placeOf(pageOfPlace(place), keyOfPlace(place))).toBe(place);
    }
    expect([5, 10, 11, 20].map(pagesOf)).toEqual([1, 1, 2, 2]);
  });
});

describe('BarPages', () => {
  const setup = (count = 2) => {
    const turned: number[] = [];
    return { pages: new BarPages(count, (page) => turned.push(page)), turned };
  };

  it('the key shows the other page only while it is down', () => {
    const { pages, turned } = setup();
    pages.hold(true);
    expect(pages.shown).toBe(1);
    pages.hold(false);
    expect(pages.shown).toBe(0);
    pages.keep(1);
    pages.hold(true);
    expect(pages.shown).toBe(0);
    pages.hold(false);
    expect(pages.shown).toBe(1);
    expect(turned).toEqual([1, 0, 1, 0, 1]);
  });

  it('the switch keeps its page, also when it was clicked beside the held key', () => {
    const { pages, turned } = setup();
    pages.hold(true);
    pages.keep(1);
    pages.hold(false);
    expect(pages.shown).toBe(1);
    expect(turned).toEqual([1]);
  });

  it('a drag turns the page until it is over', () => {
    const { pages } = setup();
    pages.carry(1);
    expect(pages.shown).toBe(1);
    // Shift changes nothing under the hand that carries.
    pages.hold(true);
    expect(pages.shown).toBe(1);
    pages.hold(false);
    pages.carry(null);
    expect(pages.shown).toBe(0);
  });

  it('a bar of one page never turns', () => {
    const { pages, turned } = setup(1);
    pages.hold(true);
    pages.keep(1);
    pages.carry(1);
    expect(pages.shown).toBe(0);
    expect(turned).toEqual([]);
  });
});

describe('when the second page is worth a word', () => {
  afterEach(() => setSecondPageNeeded(false));

  it('from the level of the first skill behind the first five', () => {
    const entry = TEST_SKILL_CATALOG.skills['skill.heavy_blow'];
    if (!entry) throw new Error('fixture');
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => `skill.${id}`);
    const levels = [1, 1, 3, 5, 8, 10];
    const catalog = {
      ...TEST_SKILL_CATALOG,
      skills: Object.fromEntries(
        ids.map((id, i) => [id, { ...entry, id, levelRequired: levels[i] ?? 0 }]),
      ),
      classes: { 'class.warden': ids },
    };
    expect(secondPageLevel(catalog, 'class.warden')).toBe(10);
    expect(secondPageLevel(TEST_SKILL_CATALOG, 'class.warden')).toBeNull();
    expect(secondPageLevel(null, 'class.warden')).toBeNull();
  });

  it('nobody is told before a world says so', () => {
    expect(secondPageNeeded()).toBe(false);
    setSecondPageNeeded(true);
    expect(secondPageNeeded()).toBe(true);
  });
});
