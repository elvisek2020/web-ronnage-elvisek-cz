/**
 * R2.4: what the client needs of the encounters, baked in as `__ENCOUNTER_GUIDE__` (apps/client/vite.config.ts): words, places and
 * how many phases there are. When which blow comes stays on the server. Pure, type-only imports, no I/O (vite.config.ts
 * imports it by path like guide.ts).
 */
import type { BranchAnswer } from './branches';
import type { Encounter, EncounterObjectModel } from './encounters';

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
}

/** The encounters of the content for the client build, by id; empty without any. */
export function encounterGuideOf(
  encounters: Readonly<Record<string, Encounter>> | undefined,
): EncounterGuide[] {
  return Object.values(encounters ?? {})
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map(
      ({ id, name_key, zone, mob, arena, object, phases, stands, lends, free_after, asleep }) => ({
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
      }),
    );
}
