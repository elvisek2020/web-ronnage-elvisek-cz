/**
 * The people who may still come without a recorded greeting: they are silent. Nobody since 29 December 2026, when the last five got their voices.
 * Everybody else must have portrait and voice. A name leaves the list together with its voice, the tests say when.
 */
export const PEOPLE_WITHOUT_VOICE: readonly string[] = [];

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
 * The same for things: the vector icon of their kind stands in for the painted one. Empty since 29 December 2026, when the things of the shoals (T2) and the
 * grain of V3 got theirs. New content may run ahead of its picture: its name waits here and leaves the list together with its icon.
 */
export const ITEMS_WITHOUT_ART: readonly string[] = [];
