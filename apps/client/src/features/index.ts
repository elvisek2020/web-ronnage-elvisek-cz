/** M4.20 (ADR 0082): every feature of the world. The order here means nothing (`after` decides). */
import type { ClientFeature } from '../host/context';
import { combatFeature } from './combat/feature';
import { eventsFeature } from './events/feature';
import { fameFeature } from './fame/feature';
import { hazardsFeature } from './hazards/feature';
import { npcFeature } from './npc/feature';
import { travelFeature } from './travel/feature';

export const CLIENT_FEATURES: readonly ClientFeature[] = [
  combatFeature,
  eventsFeature,
  fameFeature,
  hazardsFeature,
  npcFeature,
  travelFeature,
];
