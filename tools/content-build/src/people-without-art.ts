/**
 * The people who may still come without a painted portrait and without a recorded greeting: the sign of their role stands in the picture and they are
 * silent. P1 (docs/milestones/T1.md §7.3): the owner looks at Čeněk, Háta and Kašpar first and then decides about portraits and voices, which
 * costs his credits. Everybody else must have both. A name leaves the list together with its art, the tests say when.
 */
export const PEOPLE_WITHOUT_ART: readonly string[] = [
  'ferrywoman_hata',
  'sleepless_kaspar',
  'tide_keeper_cenek',
];

/**
 * D2 (docs/milestones/D2.md §8): the same for companions. They are people of the bundle only while `balance.companions.enabled`, so they have a list of
 * their own. Decided: no portrait and no voice; the sign of his role and the words over his head do.
 */
export const COMPANIONS_WITHOUT_ART: readonly string[] = ['runaway_tonik'];

/** Everybody of both lists who is in this content (`bundle.npcs`), sorted. */
export const peopleWithoutArt = (npcs: Readonly<Record<string, unknown>>): string[] =>
  [...PEOPLE_WITHOUT_ART, ...COMPANIONS_WITHOUT_ART]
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
