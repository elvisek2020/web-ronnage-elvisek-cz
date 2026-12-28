import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { AppearanceCatalog, ClassAppearance } from '@ronnage/content-schema';
import type { MetaResponse } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { completeSelection, defaultSelection, randomSelection } from '../appearance-model';
import { firstPerson, openingClassOf } from './people';

const BUNDLE = fileURLToPath(
  new URL('../../../../../content/dist/content.bundle.json', import.meta.url),
);
const hasContent = existsSync(BUNDLE);

/** What `/api/meta` says about looks, from the content itself. */
function shippedMeta(): Pick<MetaResponse, 'appearance' | 'classes'> {
  const content = JSON.parse(readFileSync(BUNDLE, 'utf8')) as {
    appearance: AppearanceCatalog;
    classes: Record<string, { name_key: string; appearance: ClassAppearance }>;
  };
  return {
    classes: Object.entries(content.classes).map(([id, { name_key, appearance }]) => ({
      ...{ id, nameKey: name_key, descriptionKey: name_key },
      ...{ color: appearance.color, appearanceDefaults: appearance.defaults },
    })),
    appearance: {
      slots: content.appearance.slots.map(({ id, kind, name_key }) => ({
        ...{ id, kind, nameKey: name_key },
        options: (content.appearance.options[id] ?? []).map((option) => ({
          ...{ id: option.id, nameKey: option.name_key },
          ...(option.bodies ? { bodies: option.bodies } : {}),
        })),
      })),
    },
  };
}

describe.skipIf(!hasContent)('people of the creation screen', () => {
  const meta = hasContent ? shippedMeta() : ({} as never);
  const classes = hasContent ? meta.classes.map(({ id }) => id) : [];
  const bodies = ['sturdy', 'slender'];

  it('has somebody for every class and body, whole, in options that exist and fit', () => {
    expect(openingClassOf(meta.classes)).toBe('class.rune_mage');
    expect(openingClassOf([{ id: 'class.other' }])).toBe('class.other');
    expect(openingClassOf([])).toBeNull();
    const slots = meta.appearance.slots.map(({ id }) => id).sort();
    for (const classId of classes) {
      for (const body of bodies) {
        const person = firstPerson(classId, body)!;
        expect(Object.keys(person).sort()).toEqual(slots);
        expect(completeSelection(meta, classId, person)).toEqual(person);
        expect(defaultSelection(meta, classId, body)).toEqual(person);
        // Nobody opens the screen as a beige dummy.
        expect(person.outfit_color).not.toBe('natural');
      }
    }
  });

  it('draws people whose parts go together', () => {
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const drawn = Array.from({ length: 600 }, () => randomSelection(meta, classes[0]!, random));
    let older = 0;
    for (const person of drawn) {
      expect(completeSelection(meta, classes[0]!, person)).toEqual(person);
      if (person.hair === 'none') expect(person.beard).toBe('full');
      if (person.body === 'slender') expect([person.hair, person.beard]).not.toContain('parted');
      const isOlder = person.hair_color === 'ash' || person.hair_color === 'white';
      if (isOlder || person.skin === 'pale') expect(person.outfit_color).not.toBe('natural');
      if (isOlder && person.body === 'slender') expect(person.hair).not.toBe('short');
      if (isOlder) older += 1;
      else if (person.skin === 'deep') expect(['black', 'dark_brown']).toContain(person.hair_color);
    }
    expect(older / drawn.length).toBeLessThan(0.2);
    // Everybody has a chance.
    const skins = meta.appearance.slots.find(({ id }) => id === 'skin')!.options.length;
    expect(new Set(drawn.map(({ skin }) => skin)).size).toBe(skins);
    expect(new Set(drawn.map(({ body }) => body)).size).toBe(2);
  });
});
