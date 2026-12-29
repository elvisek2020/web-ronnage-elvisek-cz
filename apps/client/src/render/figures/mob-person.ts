/**
 * R2.2 (docs/milestones/R2.md §11.2, §14.3): the look of a creature that is a person: a dressed character like the players, in what the
 * content says (`RenderCatalog.people`), with sooty skin and the lighter head of the townsfolk. Pure.
 */
import {
  voiceCallOf,
  type ClipRef,
  type ItemCatalog,
  type MobPerson,
  type PeopleVisuals,
} from '@ronnage/content-schema';
import type { RenderCatalog } from '../assets/catalog';
import { equippedGearOf, resolveLook, type CharacterLook } from './appearance-render';
import type { Mirrored } from './mirror-state';
import { trialBodyOf } from '../../encounters/trial-mobs';
import { dreamOf } from './mob-dream';
import { movesOutWhenBeaten } from './mob-tenant';
import { piecesOf, piecesOfWorn, WORN_SLOTS, wornItemsOf } from './wardrobe/pieces';

/** The person behind a template, null = an ordinary creature. */
export function mobPersonOf(catalog: RenderCatalog | null, templateId: string): MobPerson | null {
  const { people } = catalog ?? {};
  return people && Object.hasOwn(people, templateId) ? (people[templateId] ?? null) : null;
}

/** Voices of the Bdělí (`mob_call.<voice>`), a man and a woman. */
const BDELI_VOICES: ReadonlySet<string> = new Set(['vigil', 'vigil_f']);

/** P2: one of the Bdělí, told by the voice: they are tired, and beaten they go into the fog, not into smoke. */
export const isOfBdeli = ({ calls }: Pick<MobPerson, 'calls'>): boolean =>
  BDELI_VOICES.has(voiceCallOf(calls?.fight[0]?.text_key ?? '')?.voice ?? '');

/** Beaten, it runs off instead of falling. */
export const fleesWhenBeaten = (catalog: RenderCatalog | null, templateId: string): boolean =>
  mobPersonOf(catalog, templateId)?.defeat === 'flee' &&
  catalog?.visuals.characters.people !== undefined;

/**
 * R2.4: how it goes when it is beaten, for the words of the target frame; null = it lies there like every creature. P4: a stone was never alive, it only falls silent.
 * V1: a dream sleeps on. HN, PV1: an empty suit kneels and waits, a statue is a statue again.
 */
export const goesHow = (
  catalog: RenderCatalog | null,
  { model, templateId }: { readonly model?: string; readonly templateId: string },
): 'flees' | 'fades' | 'sleeps' | 'stills' | 'kneels' | 'listens' | null => {
  const trial = trialBodyOf(templateId);
  if (trial) return trial === 'armour' ? 'kneels' : 'listens';
  if (model === 'stone') return 'stills';
  if (dreamOf(templateId)) return 'sleeps';
  if (fleesWhenBeaten(catalog, templateId)) return 'flees';
  // P2: a crab leaves its house and hurries off.
  if (movesOutWhenBeaten(catalog, templateId)) return 'flees';
  const fades = mobPersonOf(catalog, templateId)?.defeat === 'fade';
  return fades && catalog?.visuals.characters.people?.fade ? 'fades' : null;
};

/** Whoever strikes with spells lets something fly, everybody else swings what it holds. */
export const fightsWithSpells = (
  catalog: RenderCatalog | null,
  person: Pick<MobPerson, 'class'>,
): boolean =>
  !!catalog &&
  Object.hasOwn(catalog.classes, person.class) &&
  catalog.classes[person.class]!.attack_anim === 'cast';

/** Names of the acts of a look (`CharacterLook.acts`). */
export const CAST_ACT = 'cast';
export const TEAR_ACT = 'tear';
export const FLEE_ACT = 'flee';
export const KNEEL_ACT = 'kneel';
export const castActOf = (skillId: string): string => `cast:${skillId}`;
export const strikeActOf = (skillId: string): string => `strike:${skillId}`;

function actsOf(people: PeopleVisuals | undefined, person: MobPerson): Record<string, ClipRef> {
  const acts: Record<string, ClipRef> = {};
  if (!people) return acts;
  const put = (name: string, ref: ClipRef | undefined) => {
    if (ref) acts[name] = ref;
  };
  put('attack', person.weapon === undefined ? undefined : people.attacks[person.weapon]);
  put(CAST_ACT, people.cast);
  for (const [skillId, { cast, strike }] of Object.entries(people.skills)) {
    put(castActOf(skillId), cast);
    put(strikeActOf(skillId), strike);
  }
  if (person.defeat === 'flee') {
    put(TEAR_ACT, people.flight.tear);
    put(FLEE_ACT, people.flight.run);
  }
  if (person.defeat === 'fade') put(KNEEL_ACT, people.fade?.kneel);
  return acts;
}

/**
 * R3 (`person.mirror`): the shadow of a player: his body and his clothes, with the acts of the person of the content. Its colours are those of the
 * shadow (`ember-body.ts`), so nothing is tinted here.
 */
export function mirrorLook(
  catalog: RenderCatalog,
  items: ItemCatalog | null,
  person: MobPerson,
  { appearance, classId, offhand, weapon, worn }: Mirrored,
  color: string,
): CharacterLook {
  return {
    ...resolveLook(
      catalog,
      classId,
      color,
      appearance,
      equippedGearOf(weapon, offhand, items),
      piecesOfWorn(worn, classId, catalog.visuals.wardrobe, items),
    ),
    acts: actsOf(catalog.visuals.characters.people, person),
  };
}

/** What to draw it from. `color` = its colour in the content, for the procedural figure. */
export function mobPersonLook(
  catalog: RenderCatalog,
  items: ItemCatalog | null,
  person: MobPerson,
  color: string,
): CharacterLook {
  const worn = Object.fromEntries(WORN_SLOTS.map((slot) => [slot, person.worn[slot] ?? '']));
  const look = resolveLook(
    catalog,
    person.class,
    color,
    {
      body: person.body,
      hair: person.hair,
      hair_color: person.hair_color,
      beard: person.beard ?? 'none',
    },
    { weapon: person.weapon ?? null, offhand: person.offhand ?? null },
    piecesOf(catalog.visuals.wardrobe, person.class, wornItemsOf(worn, items), person.simple),
  );
  const lite = (id: string) => (Object.hasOwn(catalog.assets, `${id}_lite`) ? `${id}_lite` : id);
  // Under a hood or a cap the hair is another cut, and those have one version only.
  const hairOf = (id: string) => (person.worn.head === undefined ? lite(id) : id);
  const hair = new Set(look.worn?.hair);
  const body = look.body === null ? null : lite(look.body);
  return {
    ...look,
    body,
    required: look.required.map((id) => (id === look.body && body !== null ? body : id)),
    parts: look.parts.map((id) => (hair.has(id) ? hairOf(id) : id)),
    ...(look.worn ? { worn: { ...look.worn, hair: look.worn.hair.map(hairOf) } } : {}),
    tints: { ...look.tints, skin: person.skin_color },
    acts: actsOf(catalog.visuals.characters.people, person),
  };
}
