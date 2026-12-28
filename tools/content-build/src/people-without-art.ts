/**
 * The people who may still come without a recorded greeting: they are silent. All of them got their painted portraits on 28 December 2026 (the owner's order);
 * their voices wait for his recording session. Everybody else must have both. A name leaves the list together with its voice, the tests say when.
 */
export const PEOPLE_WITHOUT_VOICE: readonly string[] = [
  'ferrywoman_hata',
  'keykeeper_kunhuta',
  'night_watch_lampert',
  'sleepless_kaspar',
  'tide_keeper_cenek',
];

/**
 * D2 (docs/milestones/D2.md §8): the same for companions. They are people of the bundle only while `balance.companions.enabled`, so they have a list of
 * their own. Decided: no voice, the words over his head do; his portrait came with the others.
 */
export const COMPANIONS_WITHOUT_VOICE: readonly string[] = ['runaway_tonik'];

/** Everybody of both lists who is in this content (`bundle.npcs`), sorted. */
export const peopleWithoutVoice = (npcs: Readonly<Record<string, unknown>>): string[] =>
  [...PEOPLE_WITHOUT_VOICE, ...COMPANIONS_WITHOUT_VOICE]
    .filter((name) => Object.hasOwn(npcs, `npc.${name}`))
    .sort();

/**
 * The same for things: the vector icon of their kind stands in for the painted one. T2 (docs/milestones/T2.md §10): the shoals came without new
 * paintings, the owner decides about them together with the portraits. A name leaves the list together with its icon.
 */
export const ITEMS_WITHOUT_ART: readonly string[] = [
  'driftwood',
  'sea_pearl',
  ...['focus', 'mace', 'shield', 'staff'].map((name) => `sea_watch_${name}`),
  // The set of level 21 in the shop.
  ...['armor', 'boots', 'cowl', 'gloves', 'helm', 'leggings', 'robe'].map(
    (name) => `shoal_${name}`,
  ),
  ...['focus', 'mace', 'shield', 'staff'].map((name) => `shoal_${name}`),
  // V3: asleep, nobody can have one yet.
  'glowing_grain',
];
