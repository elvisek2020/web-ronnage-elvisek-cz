import type { GameModule } from '../core';
import { aiModule } from './ai';
import { answersModule } from './answers';
import { aoiModule } from './aoi';
import { branchesModule } from './branches';
import { bucklesModule } from './buckles';
import { chestModule } from './chest';
import { combatModule } from './combat';
import { companionsModule } from './companions';
import { discoveryModule } from './discovery';
import { effectsModule } from './effects';
import { encountersModule } from './encounters';
import { eventsModule } from './events';
import { gmModule } from './gm';
import { hazardsModule } from './hazards';
import { inventoryModule } from './inventory';
import { lampsModule } from './lamps';
import { locomotionModule } from './locomotion';
import { lootModule } from './loot';
import { marksModule } from './marks';
import { movementModule } from './movement';
import { npcModule } from './npc';
import { partyModule } from './party';
import { presenceModule } from './presence';
import { progressionModule } from './progression';
import { questsModule } from './quests';
import { restModule } from './rest';
import { shopModule } from './shop';
import { skillsModule } from './skills';
import { spatialModule } from './spatial';
import { spawnModule } from './spawn';
import { tideModule } from './tide';
import { travelModule } from './travel';
import { vitalsModule } from './vitals';

/**
 * Modules active in the game. List order does not matter: createSimulation sorts by dependsOn
 * and breaks ties by module id, so system order and subscription order are the same whatever
 * the order here. To make module A run before an independent module B, declare the dependency.
 * `_template` is intentionally not listed.
 */
export const GAME_MODULES: readonly GameModule[] = [
  spatialModule,
  presenceModule,
  movementModule,
  aoiModule,
  vitalsModule,
  combatModule,
  locomotionModule,
  spawnModule,
  aiModule,
  progressionModule,
  // M4.7: GM world effects (teleport); resolves after aoi (ties by id).
  gmModule,
  // M4.8 (ADR 0025): sitting and resting; resolves after locomotion (ties by id).
  restModule,
  // M5: inventory (after progression) and loot (after spawn, combat and inventory).
  inventoryModule,
  lootModule,
  // M7 (ADR 0031): timed effects and skills.
  effectsModule,
  skillsModule,
  // M5.1 (ADR 0033): town invasions and the XP boost; resolves right after ai (ties by id).
  eventsModule,
  // M6.2 (ADR 0040): discoveries (waystones, landmark areas) and waystone travel / respawn points.
  discoveryModule,
  travelModule,
  // M6 (ADR 0049, ADR 0050): conversations with NPCs and trading; resolve last.
  npcModule,
  shopModule,
  // M6.1 (ADR 0051): quests and daily contracts; needs npc, so it resolves right before shop (by id).
  questsModule,
  // M4.18 (ADR 0070): ground that hurts; resolves right after gm (ties by id).
  hazardsModule,
  // M6.5 (ADR 0083): chests at a keeper; resolves right after npc (ties by id).
  chestModule,
  // R2.1 (ADR 0088): attacks announced on the ground; resolves right after hazards (ties by id).
  marksModule,
  // R2.4 (ADR 0090): fights that belong to one character; `quests` needs it.
  encountersModule,
  // R3 (ADR 0093): the answer of a character and the buttons it changes; `skills` needs it.
  branchesModule,
  // P1 (ADR 0095): the sea that comes and goes; needs npc (the world time), resolves last (ties by id).
  tideModule,
  // P3: lamps anybody may light; resolves right after spawn (ties by id), so `ai` and `quests` may ask it.
  lampsModule,
  // R3: the question at the lamp; needs quests (right before shop by id).
  answersModule,
  // V3 (ADR 0097): buckles tempered by a smith; resolves right after npc (ties by id).
  bucklesModule,
  // D1 (ADR 0099): who goes with whom; resolves right before spawn (ties by id), below everybody who will ask it.
  partyModule,
  // D2 (ADR 0100): somebody who goes with whoever is alone; needs quests (right after answers by id), nobody needs it.
  companionsModule,
];
