/**
 * R2.2: the creatures that are people, baked into the render catalog of the client (`RenderCatalog.people`, `renderCatalogOf` in
 * apps/client/vite.config.ts). Pure, no I/O, only type imports.
 */
import type { MobPerson } from './mob-person';
import type { MobTenant } from './mob-tenant';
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

/** P2: roofs, words and the way out of creatures that are no people (`RenderCatalog.tenants`): mob id → what the client needs, sorted by id. */
export function mobTenantsOf(
  mobs: Readonly<Record<string, { readonly appearance: MobTenant }>>,
): Record<string, MobTenant> {
  const tenants: Record<string, MobTenant> = {};
  for (const id of Object.keys(mobs).sort()) {
    const { roof, calls, defeat } = mobs[id]?.appearance ?? {};
    if (!roof && !calls && !defeat) continue;
    tenants[id] = { ...(roof && { roof }), ...(calls && { calls }), ...(defeat && { defeat }) };
  }
  return tenants;
}
