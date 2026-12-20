import type { ZodType } from 'zod';
import type { CommandHandler } from './commands';
import type { SimContext } from './context';
import type { EventBus } from './events';
import type { SystemDef } from './scheduler';
import type { ComponentDef } from './types';

/**
 * Game module contract (PRD §5). A new game system = a new folder in src/modules/<id>/
 * plus one entry in modules/registry.ts; no other module changes.
 */
export interface GameModule {
  /** snake_case, e.g. "loot". */
  id: string;
  /** Module ids that must be registered and are initialised before this one. */
  dependsOn?: string[];
  /** Content sections this module needs; validated against `content[key]` at createSimulation. */
  contentSchemas?: Record<string, ZodType>;
  components?: ComponentDef[];
  commands?: CommandHandler[];
  systems?: SystemDef[];
  /** Called once at createSimulation, in resolved order. */
  subscribe?: (bus: EventBus, ctx: SimContext) => void;
}
