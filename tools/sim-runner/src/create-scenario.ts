/** Scenario factory of the CLI (separate file: combat-scenario.ts builds on scenario.ts). */
import { createCombatScenario } from './combat-scenario';
import { createSteerScenario } from './steer-scenario';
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
  return createWalkersScenario(options);
}
