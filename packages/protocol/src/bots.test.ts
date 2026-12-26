import { describe, expect, it } from 'vitest';
import {
  BOTS_ADMIN_ONLY_COMMANDS,
  BOTS_GM_COMMAND_NAMES,
  BOTS_GM_COMMAND_SCHEMAS,
  BOTS_LIMITS,
  isBotsGmCommand,
} from './bots';
import { BotsPlanSchema, BotsSyncRequestSchema } from './bots-service';
import { GmCommandSchema } from './chat';
import * as protocol from './index';

const life = {
  cmd: 'bots_life',
  on: true,
  count: 15,
  hours: { from: 8, to: 23 },
  regions: ['glades'],
  minutes: null,
};

describe('bots_* commands', () => {
  it('are GM commands, each with its schema', () => {
    expect(BOTS_GM_COMMAND_SCHEMAS.map((schema) => schema.shape.cmd.value)).toEqual([
      ...BOTS_GM_COMMAND_NAMES,
    ]);
    const parsed = GmCommandSchema.parse(life);
    expect(parsed).toEqual(life);
    expect(isBotsGmCommand(parsed)).toBe(true);
    expect(isBotsGmCommand(GmCommandSchema.parse({ cmd: 'who' }))).toBe(false);
    // Whoever only reads is not in the list of changes.
    expect(BOTS_ADMIN_ONLY_COMMANDS).toEqual([
      'bots_life',
      'bots_load_start',
      'bots_stop',
      'bots_reset',
    ]);
  });

  it('refuse more than 50 bots, a load test without an end and nonsense hours', () => {
    const bad = [
      { ...life, count: BOTS_LIMITS.maxBots + 1 },
      { ...life, hours: { from: 8, to: 8 } },
      { ...life, hours: { from: 24, to: 3 } },
      { ...life, regions: ['Glades!'] },
      { cmd: 'bots_load_start', count: 51, minutes: 15 },
      { cmd: 'bots_load_start', count: 50 },
      { cmd: 'bots_load_start', count: 50, minutes: 61 },
      { cmd: 'bots_load_start', count: 50, minutes: 0 },
      { cmd: 'bots_stop', what: 'server' },
    ];
    for (const payload of bad) expect(GmCommandSchema.safeParse(payload).success).toBe(false);
    expect(
      GmCommandSchema.safeParse({ ...life, hours: { from: 22, to: 6 } }).success, // over midnight
    ).toBe(true);
  });
});

describe('internal API of the service', () => {
  it('is not part of the package the browser gets', () => {
    expect(Object.keys(protocol).filter((name) => /BotsSync|BotsPlan|BOTS_API/.test(name))).toEqual(
      [],
    );
  });

  it('holds the cap in the plan and in the report', () => {
    expect(BotsPlanSchema.safeParse({ mode: 'life', count: 51, regions: [] }).success).toBe(false);
    const report = {
      instance: '00000000-0000-4000-8000-000000000000',
      version: '20261223.0000',
      protocolVersion: 11,
      contentHash: '0123456789abcdef',
      bots: [{ slot: 49, state: 'playing' }],
      errors: [{ reason: 'join_failed', count: 2 }],
    };
    expect(BotsSyncRequestSchema.safeParse(report).success).toBe(true);
    for (const bad of [
      { bots: [{ slot: 50, state: 'playing' }] },
      { errors: [{ reason: 'Bearer abc.def', count: 1 }] },
      { contentHash: 'x' },
    ]) {
      expect(BotsSyncRequestSchema.safeParse({ ...report, ...bad }).success).toBe(false);
    }
  });
});
