/**
 * R2.2: the creatures that are people, baked into the render catalog of the client (`RenderCatalog.people`, `renderCatalogOf` in
 * apps/client/vite.config.ts). Pure, no I/O, only type imports.
 */
import type { MobPerson } from './mob-person';
import type { Mob } from './schemas';

/** Mob id → the person, sorted by id for a deterministic build. */
export function mobPeopleOf(
  mobs: Readonly<Record<string, Pick<Mob, 'appearance'>>>,
): Record<string, MobPerson> {
  const people: Record<string, MobPerson> = {};
  for (const id of Object.keys(mobs).sort()) {
    const person = mobs[id]?.appearance.person;
    if (person) people[id] = person;
  }
  return people;
}
