/**
 * `gm`: world effects of game-master commands (M4.7, docs/modules/gm.md, ADR 0024). Only system
 * commands queued by the server after its role check and audit write; no components, no systems.
 * Chat itself is not a sim module (ADR 0023): it changes no world state.
 */
import { BalanceSchema, ZoneSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import './events';
import { teleportCommand } from './commands';

export { GM_COMMANDS, GM_ERRORS, type GmError, type TeleportPayload } from './types';

export const gmModule: GameModule = {
  id: 'gm',
  dependsOn: ['spatial', 'movement', 'presence'],
  contentSchemas: {
    zones: z.record(z.string(), ZoneSchema),
    balance: z.looseObject({ movement: BalanceSchema.shape.movement }),
  },
  commands: [teleportCommand],
};
