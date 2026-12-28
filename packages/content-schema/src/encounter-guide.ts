/**
 * R2.4: what the client needs of the encounters, baked in as `__ENCOUNTER_GUIDE__` (apps/client/vite.config.ts): words, places and
 * how many phases there are. When which blow comes stays on the server. Pure, type-only imports, no I/O (vite.config.ts
 * imports it by path like guide.ts).
 */
import type { BranchAnswer } from './branches';
import type { Encounter, EncounterDrops, EncounterObjectModel } from './encounters';

export interface EncounterGuide {
  id: string;
  nameKey: string;
  zone: string;
  /** Template of the creature (`MobState.templateId`, `RenderCatalog.people`). */
  mob: string;
  arena: { x: number; z: number; radius: number };
  object: { model: EncounterObjectModel; x: number; z: number; useRadiusM: number };
  /** In their order: `encounter_state.phase` 1 = the first one. */
  phases: { id: string; nameKey: string }[];
  /** P4: the creature takes no step and never turns. */
  stands?: true;
  /** R3: the answer it lends (`encounter.lends`), and the quest after which it is free. */
  lends?: BranchAnswer;
  freeAfter?: string;
  /** V1: drawn and offered only while the own role (`chat_status`) is staff. */
  asleep?: true;
  /** PV1: so many draughts go down in one fight; how many are left comes with `encounter_state`. */
  draughts?: number;
  /** HN, PV1: it has a skin that opens for so long; whether it is open now comes with `encounter_state`. */
  skin?: { opensMs: number; kneelsMs: number; shutsOnMark: boolean };
  /** HN: what hangs over the arena, in the order of `encounter_state.drops`. */
  drops?: {
    model: EncounterDrops['model'];
    r: number;
    useRadiusM: number;
    pullMs: number;
    places: { id: string; x: number; z: number; rope: { x: number; z: number } }[];
  };
  /** PV1: some phase has a hush: whoever draws and forgives it knows its length before the first one. */
  hush?: { fadeMs: number; listenMs: number; forgiveMs: number };
}

const msOf = (seconds: number): number => Math.round(seconds * 1000);

/** HN, PV1: what a fight has beyond marks and phases; nothing for one that has none of it. */
function rulesOf({ draughts, drops, phases, skin }: Encounter): Partial<EncounterGuide> {
  const hush = phases.find(({ special }) => special?.hush)?.special?.hush;
  return {
    ...(draughts === undefined ? {} : { draughts }),
    ...(skin
      ? {
          skin: {
            opensMs: msOf(skin.opened.s),
            kneelsMs: msOf(skin.opened.kneel_s),
            shutsOnMark: skin.opened.shuts_on_mark === true,
          },
        }
      : {}),
    ...(drops
      ? {
          drops: {
            ...{ model: drops.model, r: drops.r, useRadiusM: drops.use_radius_m },
            pullMs: msOf(drops.pull_s),
            places: drops.places.map(({ id, at, rope }) => ({ id, ...at, rope })),
          },
        }
      : {}),
    ...(hush
      ? {
          hush: {
            fadeMs: msOf(hush.fade_s),
            listenMs: msOf(hush.listen_s),
            forgiveMs: msOf(hush.forgive_s),
          },
        }
      : {}),
  };
}

/** The encounters of the content for the client build, by id; empty without any. */
export function encounterGuideOf(
  encounters: Readonly<Record<string, Encounter>> | undefined,
): EncounterGuide[] {
  return Object.values(encounters ?? {})
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((encounter) => {
      const { id, name_key, zone, mob, arena, object, phases, stands, lends, free_after, asleep } =
        encounter;
      return {
        id,
        nameKey: name_key,
        zone,
        mob,
        arena: { ...arena.center, radius: arena.radius },
        object: { model: object.model, ...object.at, useRadiusM: object.use_radius_m },
        phases: phases.map((phase) => ({ id: phase.id, nameKey: phase.name_key })),
        ...(stands ? { stands } : {}),
        ...(lends === undefined ? {} : { lends }),
        ...(free_after === undefined ? {} : { freeAfter: free_after }),
        ...(asleep ? { asleep } : {}),
        ...rulesOf(encounter),
      };
    });
}
