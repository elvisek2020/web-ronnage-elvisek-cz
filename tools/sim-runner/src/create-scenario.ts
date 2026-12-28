/** Scenario factory of the CLI (separate file: combat-scenario.ts builds on scenario.ts). */
import { createChestScenario } from './chest-scenario';
import { createCombatScenario } from './combat-scenario';
import { createCompanionScenario } from './companion-scenario';
import { createInvasionScenario } from './invasion-scenario';
import { createLootScenario } from './loot-scenario';
import { createQuestScenario } from './quest-scenario';
import { createShopScenario } from './shop-scenario';
import { createSkillsScenario } from './skills-scenario';
import { createSteerScenario } from './steer-scenario';
import { createWorldScenario } from './world-scenario';
import { ScenarioError } from './nav';
import {
  createIdleScenario,
  createWalkersScenario,
  type Scenario,
  type ScenarioName,
  type WalkersOptions,
} from './scenario';

export function createScenario(name: ScenarioName, options: WalkersOptions): Scenario {
  if (name === 'idle') return createIdleScenario(options.content);
  if (name === 'combat') return createCombatScenario(options);
  if (name === 'steer') return createSteerScenario(options);
  if (name === 'loot') return createLootScenario(options);
  if (name === 'skills') return createSkillsScenario(options);
  if (name === 'invasion') return createInvasionScenario(options);
  if (name === 'world') return createWorldScenario(options);
  if (name === 'shop') return createShopScenario(options);
  if (name === 'quests') return createQuestScenario(options);
  if (name === 'chest') return createChestScenario(options);
  // R2.3: many simulations, not one (chain-scenario.ts).
  if (name === 'chain') throw new ScenarioError('is played by chainPlays, not as one run');
  if (options.companions !== undefined) {
    return createCompanionScenario(options, options.companions);
  }
  return createWalkersScenario(options);
}
