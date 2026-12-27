/**
 * `hazards` (M4.18, ADR 0070, docs/modules/hazards.md): ground that hurts player characters (the glowing cracks of the ash
 * waste and the crater). Reads the ground of the compiled map (`hazardGridFor` of `spatial`) and `balance.hazards`; without
 * that part of the content nothing burns. R2.1 (ADR 0088): also patches of such ground that creatures leave behind. Damage goes through `vitals.applyDamage` with the id of the hazard. The cost of
 * such ground for paths belongs to `movement`. V1 (ADR 0096): crusts of a
 * private fight, on which nobody burns. Not persisted.
 */
import { BalanceSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import './events';
import { shelterCommand } from './commands';
import { HazardCrust, HazardPatch, HazardShelter, HazardTrace } from './components';
import { subscribeHazards } from './subscriptions';
import { burnSystem, crustsSystem } from './systems';
import { HAZARDS_MODULE_ID } from './types';

export {
  addPatch,
  burningOn,
  endPatches,
  endPatchesOf,
  hurtingGroundBy,
  hurtingGroundIn,
  isShelteredFromMarks,
  type PatchSpec,
} from './api';
export { type FloodBurn, HazardCrust, HazardPatch, HazardShelter, HazardTrace } from './components';
export {
  type CrustSpec,
  crustsFor,
  crustsOf,
  endCrustsOf,
  holdCrusts,
  layCrust,
  releaseCrusts,
} from './crusts';
export {
  HAZARDS_COMMANDS,
  HAZARDS_ERRORS,
  HAZARDS_MODULE_ID,
  HAZARDS_SYSTEMS,
  type HazardsError,
  type ShelterPayload,
} from './types';

export const hazardsModule: GameModule = {
  id: HAZARDS_MODULE_ID,
  // `gm`: super mode is set before the ground is asked.
  dependsOn: ['spatial', 'movement', 'presence', 'vitals', 'gm'],
  contentSchemas: {
    balance: z.looseObject({
      hazards: BalanceSchema.shape.hazards,
      marks: BalanceSchema.shape.marks,
    }),
  },
  components: [HazardTrace, HazardShelter, HazardPatch, HazardCrust],
  commands: [shelterCommand],
  systems: [burnSystem, crustsSystem],
  subscribe: subscribeHazards,
};
