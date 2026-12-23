/**
 * `gm`: world effects of game-master commands (M4.7, docs/modules/gm.md, ADR 0024). Only system
 * commands queued by the server after its role check and audit write; no systems. M4.15: `gm.super`,
 * the staff test mode of one character (component `SuperMode`).
 * Chat itself is not a sim module (ADR 0023): it changes no world state.
 */
import { BalanceSchema, ZoneSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import './events';
import { superCommand, teleportCommand } from './commands';
import { SuperMode } from './components';

export { SUPER_MODE_OFF, SuperMode, superModeOf } from './components';
export {
  GM_COMMANDS,
  GM_ERRORS,
  type GmError,
  type SuperPayload,
  type TeleportPayload,
} from './types';

export const gmModule: GameModule = {
  id: 'gm',
  // M4.15: `vitals` (super mode).
  dependsOn: ['spatial', 'movement', 'presence', 'vitals'],
  contentSchemas: {
    zones: z.record(z.string(), ZoneSchema),
    balance: z.looseObject({ movement: BalanceSchema.shape.movement }),
  },
  components: [SuperMode],
  commands: [teleportCommand, superCommand],
};
