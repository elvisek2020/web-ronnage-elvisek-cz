/**
 * R2.2 (docs/milestones/R2.md §11): creatures that are people. What they are drawn from exists, in the slots and for the class they
 * name, their shouts have keys the voices know, and a band has more than one kind of creature. Pure.
 */
import {
  voiceCallOf,
  VOICE_MOMENTS,
  WEAR_SLOTS,
  type AppearanceCatalog,
  type CharacterClass,
  type CharacterVisuals,
  type Item,
  type Mob,
  type MobPerson,
  type MobTenant,
  type Wardrobe,
} from '@ronnage/content-schema';
import { fitsBody } from '@ronnage/shared';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';
import { drawnBy } from './wardrobe';

export interface MobPeopleCheckInput {
  mobs: ReadonlyMap<string, Loaded<Mob>>;
  classes: ReadonlyMap<string, Loaded<CharacterClass>>;
  items: ReadonlyMap<string, Loaded<Item>>;
  /** Undefined = failed to load, or not there: what needs it is not checked. */
  appearance: AppearanceCatalog | undefined;
  wardrobe: Wardrobe | undefined;
  gear: CharacterVisuals['gear'] | undefined;
  /** Files that failed to load (references to them are not reported again). */
  invalidIds: ReadonlySet<string>;
}

/** Text keys of everything a person shouts. */
export const mobCallKeys = (person: MobPerson | undefined): string[] =>
  person?.calls
    ? [
        ...person.calls.fight,
        person.calls.flee,
        person.calls.end,
        ...VOICE_MOMENTS.map((moment) => person.calls?.[moment]),
      ].flatMap((call) => (call ? [call.text_key] : []))
    : [];

/** The same of a creature that lives in something (Pan domácí) or is a thing (the stone): also what it says at its skills, phases and objects. */
export const tenantCallKeys = (calls: MobTenant['calls']): string[] =>
  calls
    ? [
        ...calls.fight,
        calls.flee,
        ...Object.values(calls.cast ?? {}),
        ...(calls.phases ?? []),
        calls.end,
        ...Object.values(calls.used ?? {}),
      ].flatMap((call) => (call ? [call.text_key] : []))
    : [];

function personIssues(
  { classes, items, appearance, wardrobe, gear, invalidIds }: MobPeopleCheckInput,
  person: MobPerson,
  at: (path: readonly PropertyKey[], message: string) => void,
): void {
  if (!classes.has(person.class) && !invalidIds.has(person.class)) {
    at(['class'], `unknown class "${person.class}"`);
  }
  for (const slot of ['body', 'hair', 'hair_color', 'beard'] as const) {
    const id = person[slot];
    if (id === undefined || !appearance) continue;
    const option = appearance.options[slot]?.find((one) => one.id === id);
    if (!option) at([slot], `unknown option "${id}" of ${slot} (content/appearance.yaml)`);
    else if (!fitsBody(option, person.body)) {
      at([slot], `"${id}" does not go with the body "${person.body}" (content/appearance.yaml)`);
    }
  }
  for (const slot of WEAR_SLOTS) {
    const id = person.worn[slot];
    if (id === undefined || invalidIds.has(id)) continue;
    const item = items.get(id)?.value;
    if (!item) at(['worn', slot], `unknown item "${id}"`);
    else if (item.slot !== slot) at(['worn', slot], `${id} is not worn on ${slot}`);
    else if (wardrobe && !drawnBy(wardrobe, item, person.class)) {
      at(['worn', slot], `${id} has no model (content/visuals/wardrobe.yaml)`);
    }
  }
  const { simple } = person;
  if (simple !== undefined && wardrobe) {
    const known = Object.values(wardrobe.classes).some(({ families }) =>
      Object.hasOwn(families, simple),
    );
    if (!known)
      at(['simple'], `no class has the family "${simple}" (content/visuals/wardrobe.yaml)`);
  }
  for (const hand of ['weapon', 'offhand'] as const) {
    const id = person[hand];
    if (id !== undefined && gear && !Object.hasOwn(gear, id)) {
      at([hand], `${id} has no gear mount (content/visuals/characters.yaml)`);
    }
  }
  person.calls?.fight.forEach(({ text_key }, i) => {
    const call = voiceCallOf(text_key)?.call;
    if (!/^call\d$/.test(call ?? '')) {
      at(['calls', 'fight', i, 'text_key'], 'must be mob_call.<voice>.call1 to call4');
    }
  });
  for (const call of ['flee', 'end', ...VOICE_MOMENTS] as const) {
    const key = person.calls?.[call]?.text_key;
    if (key !== undefined && voiceCallOf(key)?.call !== call) {
      at(['calls', call, 'text_key'], `must be mob_call.<voice>.${call}`);
    }
  }
}

/** Every problem (empty = consistent). */
export function checkMobPeople(input: MobPeopleCheckInput): ContentIssue[] {
  const issues: ContentIssue[] = [];
  const bands = new Map<string, Loaded<Mob>[]>();
  for (const mob of input.mobs.values()) {
    const { person } = mob.value.appearance;
    if (person) {
      personIssues(input, person, (path, message) =>
        issues.push(issueAt(mob.source, ['appearance', 'person', ...path], message)),
      );
    }
    const band = mob.value.ai.pack_call?.band;
    if (band !== undefined) bands.set(band, [...(bands.get(band) ?? []), mob]);
  }
  for (const [band, [only, ...others]] of bands) {
    if (!only || others.length > 0) continue;
    issues.push(
      issueAt(
        only.source,
        ['ai', 'pack_call', 'band'],
        `nobody else belongs to the band "${band}"`,
      ),
    );
  }
  return issues;
}
