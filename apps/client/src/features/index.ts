/** M4.20 (ADR 0082): every feature of the world. The order here means nothing (`after` decides). */
import type { ClientFeature } from '../host/context';
import { answersFeature } from './answers/feature';
import { bucklesFeature } from './buckles/feature';
import { calmFeature } from './calm/feature';
import { castleFeature } from './castle/feature';
import { chestFeature } from './chest/feature';
import { combatFeature } from './combat/feature';
import { creaturesFeature } from './creatures/feature';
import { effectsFeature } from './effects/feature';
import { encountersFeature } from './encounters/feature';
import { eventChainsFeature } from './event-chains/feature';
import { eventsFeature } from './events/feature';
import { fameFeature } from './fame/feature';
import { fightsFeature } from './fights/feature';
import { findsFeature } from './finds/feature';
import { hazardsFeature } from './hazards/feature';
import { indoorsFeature } from './indoors/feature';
import { lampFeature } from './lamp/feature';
import { lampsFeature } from './lamps/feature';
import { lessonsFeature } from './lessons/feature';
import { lightsFeature } from './lights/feature';
import { lookFeature } from './look/feature';
import { npcFeature } from './npc/feature';
import { partyFeature } from './party/feature';
import { passingFeature } from './passing/feature';
import { peopleFeature } from './people/feature';
import { portalsFeature } from './portals/feature';
import { qualityOfferFeature } from './quality-offer/feature';
import { seenFeature } from './seen/feature';
import { sidekickFeature } from './sidekick/feature';
import { skillsFeature } from './skills/feature';
import { smithFeature } from './smith/feature';
import { strikesFeature } from './strikes/feature';
import { tideFeature } from './tide/feature';
import { touchFeature } from './touch/feature';
import { trialsFeature } from './trials/feature';
import { travelFeature } from './travel/feature';
import { voicesFeature } from './voices/feature';
import { walkersFeature } from './walkers/feature';

export const CLIENT_FEATURES: readonly ClientFeature[] = [
  answersFeature,
  bucklesFeature,
  calmFeature,
  castleFeature,
  chestFeature,
  combatFeature,
  creaturesFeature,
  effectsFeature,
  encountersFeature,
  eventChainsFeature,
  eventsFeature,
  fameFeature,
  fightsFeature,
  findsFeature,
  hazardsFeature,
  indoorsFeature,
  lampFeature,
  lampsFeature,
  lessonsFeature,
  lightsFeature,
  lookFeature,
  npcFeature,
  partyFeature,
  passingFeature,
  peopleFeature,
  portalsFeature,
  qualityOfferFeature,
  seenFeature,
  sidekickFeature,
  skillsFeature,
  smithFeature,
  strikesFeature,
  tideFeature,
  touchFeature,
  travelFeature,
  trialsFeature,
  voicesFeature,
  walkersFeature,
];
