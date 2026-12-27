/** M4.20 (ADR 0082): every feature of the zone room. The order here means nothing (`after` decides). */
import type { ServerFeature } from '../rooms/host/room-host';
import { answersFeature } from './answers/feature';
import { barFeature } from './bar/feature';
import { bucklesFeature } from './buckles/feature';
import { chestFeature } from './chest/feature';
import { encountersFeature } from './encounters/feature';
import { eventsFeature } from './events/feature';
import { fightsFeature } from './fights/feature';
import { hazardsFeature } from './hazards/feature';
import { inventoryFeature } from './inventory/feature';
import { lampsFeature } from './lamps/feature';
import { npcFeature } from './npc/feature';
import { questsFeature } from './quests/feature';
import { tideFeature } from './tide/feature';
import { walkersFeature } from './walkers/feature';
import { worldFeature } from './world/feature';
import { wornFeature } from './worn/feature';

export const SERVER_FEATURES: readonly ServerFeature[] = [
  answersFeature,
  barFeature,
  bucklesFeature,
  chestFeature,
  encountersFeature,
  eventsFeature,
  fightsFeature,
  hazardsFeature,
  inventoryFeature,
  lampsFeature,
  npcFeature,
  questsFeature,
  tideFeature,
  walkersFeature,
  worldFeature,
  wornFeature,
];
