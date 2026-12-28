/**
 * M4.20 (docs/modules/client-host.md): the numbers below zero. Entities of the server are positive; whatever the client
 * draws itself and a click, a hover or the layout of the plates has to name takes its id from a range of its own here.
 * An id has one owner (`golden-pick-ids.test.ts`) and never goes to the server.
 * Free: -923 … -926 (four fights of R2.4 and R3, too few since P3), -929 … -936 (eight, too few since HN and PV1) and -971 … -979.
 */
export interface PickIds {
  /** Id of the thing at `index` (from 0). */
  readonly id: (index: number) => number;
  /** Index behind an id, null when it belongs to somebody else. */
  readonly indexOf: (id: number) => number | null;
  readonly count: number;
}

const range = (first: number, count: number): PickIds => ({
  id: (index) => first - index,
  indexOf: (id) => {
    const index = first - id;
    return Number.isInteger(index) && index >= 0 && index < count ? index : null;
  },
  count,
});

export const PICK_IDS = {
  /** The name above a waystone; only laid out, never picked. */
  waystoneLabel: range(-1, 99),
  /** M6.5: chests beside their keepers, in the order of the keepers in the guide (`chests.ts`). */
  chest: range(-100, 200),
  /** Order of the totems in the map (`fame/totems.ts`). */
  totem: range(-300, 200),
  /** Running number of the shown points, begins again at the end (`quest-objects.ts`). */
  questObject: range(-500, 400),
  /** The two plates of the quest objects (one at hand, one under the pointer); only laid out. */
  questPlate: range(-901, 2),
  /** R2.3: points of the object of a step of an event, i.e. its fires (`event-fires/`). */
  eventFire: range(-903, 8),
  /** R2.3: the plate over them (one so far); only laid out. */
  eventPlate: range(-911, 2),
  /** R2.4: portals in the order of the zone (`WorldGuideZone.portals`). */
  portal: range(-913, 8),
  /** R2.4: the plates over them; only laid out. */
  portalPlate: range(-921, 2),
  /** R2.4: objects that begin a private fight, in the order of `__ENCOUNTER_GUIDE__`. */
  encounter: range(-980, 16),
  /** R2.4: the plates over them; only laid out. */
  encounterPlate: range(-927, 2),
  /** P3: lamps anybody may light (`zone.lamps`), all points of the first group, then of the next. */
  lamp: range(-937, 8),
  /** P3: the plates over them; only laid out. */
  lampPlate: range(-945, 2),
  /** D2: the plate over the own companion; only laid out: he takes no click (one of two so far). */
  companionPlate: range(-947, 2),
  /** H1: what one can lay a hand on in the castle Strážov, in the order of `castleSpots`: bell, orders, Nikdo, embrasures. */
  castle: range(-949, 12),
  /** H1: the plates over them; only laid out. */
  castlePlate: range(-961, 2),
  /** HN: ropes over the arena of the own fight, in the order of the guide (`EncounterGuide.drops`). */
  rope: range(-963, 6),
  /** HN: the plates over them; only laid out. */
  ropePlate: range(-969, 2),
  /** P1: what the ebb left for the own character (0) and the shelf in Brodec (1). */
  find: range(-996, 2),
  /** P1: the plates over them; only laid out. */
  findPlate: range(-998, 2),
  /** Order of the people in the guide (`npc/npc-guide.ts`). */
  person: range(-1000, Number.POSITIVE_INFINITY),
} as const satisfies Readonly<Record<string, PickIds>>;
