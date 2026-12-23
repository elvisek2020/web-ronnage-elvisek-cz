import { describe, expect, it } from 'vitest';
import { SKILL_ICONS } from '@ronnage/content-schema';
import { ROLE_ICONS } from '../npc/dialogue-model';
import { SKILL_ICON_PATHS, iconPaths } from './icons';

/** Absolute and relative SVG path commands with numbers only (no external references). */
const PATH = /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s-]+$/;

describe('skill icons (M7)', () => {
  it('draws every SKILL_ICONS id of the content (own drawings, no downloads)', () => {
    for (const id of SKILL_ICONS) {
      const paths = SKILL_ICON_PATHS[id];
      expect(paths, id).toBeDefined();
      expect(paths.length, id).toBeGreaterThan(0);
      for (const d of paths) expect(d, id).toMatch(PATH);
    }
  });

  it('has no drawing for an id the content does not know', () => {
    expect(Object.keys(SKILL_ICON_PATHS).sort()).toEqual([...SKILL_ICONS].sort());
  });
});

describe('window button icons (M4.11)', () => {
  it('draws the bag, person, book, map and compass icons with plain path data', () => {
    for (const name of ['bag', 'person', 'book', 'map', 'compass'] as const) {
      const paths = iconPaths(name);
      expect(paths.length, name).toBeGreaterThan(0);
      for (const d of paths) expect(d, name).toMatch(PATH);
    }
  });
});

describe('icons of the dialogue and trade windows (M6)', () => {
  it('draws the roles and the marks with plain path data', () => {
    const marks = [
      'purse',
      'speech',
      'leave',
      'undo',
      'check',
      'up',
      'down',
      'same',
      'eye',
    ] as const;
    for (const name of [...Object.values(ROLE_ICONS), ...marks]) {
      const paths = iconPaths(name);
      expect(paths.length, name).toBeGreaterThan(0);
      for (const d of paths) expect(d, name).toMatch(PATH);
    }
  });
});
