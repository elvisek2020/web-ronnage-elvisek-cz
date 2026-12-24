import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  GM_COMMAND_NAMES,
  GM_REJECT_REASONS,
  GM_SUCCESS_KEYS,
  type GmCommandPayload,
  GmCommandSchema,
} from './chat';
import { parseClientMessage } from './parse';
import type { ServerMessages } from './server-messages';
import {
  type GmMapMessage,
  STAFF_MAP_GM_COMMAND_NAMES,
  STAFF_MAP_GM_COMMAND_SCHEMAS,
  STAFF_MAP_QUIET_GM_COMMANDS,
} from './staff-map';

describe('map_watch', () => {
  it('is a quiet GM command with a success key and reasons', () => {
    expect(STAFF_MAP_GM_COMMAND_SCHEMAS.map((schema) => schema.shape.cmd.value)).toEqual([
      ...STAFF_MAP_GM_COMMAND_NAMES,
    ]);
    expect(GM_COMMAND_NAMES).toContain('map_watch');
    expect(STAFF_MAP_QUIET_GM_COMMANDS).toEqual(['map_watch']);
    expect(GM_SUCCESS_KEYS.map_watch).toBe('ui.gm.result.map_watch');
    expect(GM_REJECT_REASONS.map_unavailable.i18nKey).toBe('ui.gm.result.map_unavailable');
  });

  it('carries only on or off', () => {
    const on = { cmd: 'map_watch', on: true };
    expect(parseClientMessage('gm_command', on)).toMatchObject({ ok: true, data: on });
    expect(GmCommandSchema.safeParse({ cmd: 'map_watch', on: false }).success).toBe(true);
    for (const payload of [
      { cmd: 'map_watch' },
      { cmd: 'map_watch', on: 1 },
      { cmd: 'map_watch', on: true, target: 'Bořivoj' },
    ]) {
      expect(GmCommandSchema.safeParse(payload).success).toBe(false);
    }
    expectTypeOf<Extract<GmCommandPayload, { cmd: 'map_watch' }>['on']>().toEqualTypeOf<boolean>();
  });

  it('is answered by gm_map', () => {
    expectTypeOf<ServerMessages['gm_map']>().toEqualTypeOf<GmMapMessage>();
  });
});
