import { beforeEach, expect, it } from 'vitest';
import { TEST_SKILL_CATALOG } from '../skills/catalog';
import { byClass, find, installFakeDocument, type FakeElement } from './admin/test-dom';
import { createCastBar } from './skill-hud';

const t = (key: string) => key;
const VIEW = { skillId: 'skill.spark_rune', fraction: 0.5, remainingMs: 800, interrupted: false };

beforeEach(() => installFakeDocument());

it('the bar of the target says whether its cast can be broken: gold, or grey with a lock (R2.1)', () => {
  const bar = createCastBar(t, 'target');
  const element = bar.element as unknown as FakeElement;
  const look = () =>
    ['gold', 'grey', 'interrupted'].filter((name) =>
      element.classList.contains(`cast-bar--${name}`),
    );
  bar.set({ ...VIEW, interruptible: true }, TEST_SKILL_CATALOG);
  expect(look()).toEqual(['gold']);
  expect(element.getAttribute('aria-label')).toContain('ui.fights.can_break');
  bar.set({ ...VIEW, interruptible: true, interrupted: true }, TEST_SKILL_CATALOG);
  expect(look()).toEqual(['gold', 'interrupted']);
  expect(element.getAttribute('aria-label')).toBe('ui.cast.interrupted');
  bar.set({ ...VIEW, interruptible: false }, TEST_SKILL_CATALOG);
  expect(look()).toEqual(['grey']);
  expect(element.getAttribute('aria-label')).toContain('ui.fights.cannot_break');
  find(element, byClass('cast-bar__lock'));
});

it('an interrupt that broke nothing is told in the bar, where no name and no panel can lie over it (R2.1)', () => {
  const bar = createCastBar(t, 'target');
  const element = bar.element as unknown as FakeElement;
  const label = () => find(element, byClass('cast-bar__label')).textContent;
  const grey = { ...VIEW, interruptible: false };
  bar.set(grey, TEST_SKILL_CATALOG);
  expect(label()).toBe('ui.cast.target_casting');
  bar.set({ ...grey, held: true }, TEST_SKILL_CATALOG);
  expect(label()).toBe('ui.fights.cannot_break');
  expect(element.getAttribute('aria-label')).toBe('ui.fights.cannot_break');
  expect(element.classList.contains('cast-bar--held')).toBe(true);
  bar.set(grey, TEST_SKILL_CATALOG);
  expect(label()).toBe('ui.cast.target_casting');
  expect(element.classList.contains('cast-bar--held')).toBe(false);
});

it('the own bar knows neither', () => {
  const bar = createCastBar(t, 'own');
  bar.set(VIEW, TEST_SKILL_CATALOG);
  const { classList } = bar.element;
  expect(classList.contains('cast-bar--gold') || classList.contains('cast-bar--grey')).toBe(false);
});
