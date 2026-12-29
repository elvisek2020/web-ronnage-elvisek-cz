/**
 * K1 (ADR 0104): what a bun and a loaf are worth beyond the hour of a hunter (companion-gate.test.ts). Whoever does nothing falls as soon as without them, whoever is left
 * somewhere with the plain attack earns nothing, and a strong creature nobody beats alone is not beaten with them either.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ClassId, ContentBundle } from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import { friendsFight, mage, warden, type FriendsFight } from './friends';
import { groundsOf, hunt } from './hunter';

const CLASSES: readonly ClassId[] = ['class.warden', 'class.rune_mage'];
/** In an hour at the best place there is a hunter has 120 to 400 of them. */
const PARKED_MOST = 12;

let content: ContentBundle;
beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
}, 120_000);

describe('a character nobody plays', () => {
  it.each(CLASSES)(
    '%s: whoever only stands there gets nothing and falls; the plain attack alone is no hunt',
    (classId) => {
      const [ground] = groundsOf(content, 20, 40).filter(({ mob }) => mob.ai.type === 'aggressive');
      const left = (parked: 'stands' | 'strikes', companion: boolean, seed: number) =>
        hunt({ content, classId, level: 20, ground: ground!, seed, hours: 0.5, companion, parked });
      for (const seed of [101, 102, 103]) {
        const [alone, beside] = [false, true].map((with_) => left('stands', with_, seed));
        expect([beside!.buns, beside!.loaves, beside!.killsPerHour]).toEqual([0, 0, 0]);
        // A pebble may hold one of them for a moment.
        expect(beside!.stoodH * 3600).toBeLessThanOrEqual(alone!.stoodH * 3600 + 20);
        expect(left('strikes', true, seed).killsPerHour).toBeLessThanOrEqual(PARKED_MOST);
      }
    },
    600_000,
  );
});

describe('a strong creature', () => {
  const fight = (options: Partial<FriendsFight> & Pick<FriendsFight, 'who' | 'mob'>) =>
    friendsFight({ content, dodge: 0.66, draughts: 2, companion: true, ...options }, 20);

  it.each([warden, mage])(
    'Bouřný tur at 23: what nobody wins alone he does not win for him',
    (make) => {
      const result = fight({ who: [make(23)], mob: 'mob.storm_aurochs' });
      expect(result.won, result.line).toBeLessThanOrEqual(0.15);
      // He does help: half a loaf, and no bun.
      expect(result.loaves).toBeGreaterThan(0.5);
      expect(result.buns).toBe(0);
    },
    600_000,
  );

  it('two friends need nobody: he sits at home', () => {
    const result = fight({ who: [warden(23), mage(23)], mob: 'mob.storm_aurochs' });
    expect([result.buns, result.loaves]).toEqual([0, 0]);
    expect(result.won, result.line).toBeGreaterThanOrEqual(0.9);
  }, 600_000);

  it('three dune bulls at once: buns, and the fight takes as long as ever', () => {
    const who = [warden(23)];
    const [alone, beside] = [false, true].map((companion) =>
      fight({ who, mob: 'mob.dune_bull', count: 3, companion }),
    );
    expect(beside!.buns).toBeGreaterThan(1);
    expect(beside!.seconds / alone!.seconds).toBeGreaterThan(0.9);
  }, 600_000);
});
