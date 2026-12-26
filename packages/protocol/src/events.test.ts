import { describe, expect, it } from 'vitest';
import {
  GM_COMMAND_NAMES,
  GM_REJECT_REASONS,
  GM_SUCCESS_KEYS,
  GmCommandSchema,
  SYSTEM_MESSAGE_KEYS,
} from './chat';
import { parseClientMessage } from './parse';
import {
  EVENT_GM_COMMAND_NAMES,
  EVENT_GM_REJECT_REASONS,
  EVENT_GM_SUCCESS_KEYS,
  EVENT_GM_XP_OFF_KEY,
  EVENT_KINDS,
  EVENT_LIMITS,
  EVENT_OUTCOMES,
  EVENT_PHASES,
  EVENT_PROTOCOL_I18N_KEYS,
  EVENT_SYSTEM_KEY_PARAMS,
  EVENT_SYSTEM_KEYS,
  EventIdSchema,
  EventProgressSchema,
  EventRewardSchema,
  EventStateSchema,
  parseEventProgress,
  parseEventReward,
  parseEventState,
  XP_BOOST_EVENT_ID,
  XP_BOOST_NAME_KEY,
} from './events';
import { INVENTORY_REASONS } from './inventory';

/** M5.1 (docs/milestones/M5.1.md §3): event messages, GM commands and key lists (protocol v9 additions). */
describe('event_state', () => {
  const ENDS = 1_900_000_000_000;

  it.each([
    [
      'invasion announced',
      {
        id: 'event.ashen_raid',
        kind: 'invasion',
        nameKey: 'event.ashen_raid.name',
        phase: 'announced',
        wave: 0,
        waves: 3,
        endsAt: ENDS,
        remainingMs: 60_000,
      },
    ],
    [
      'invasion running',
      {
        id: 'event.ashen_raid',
        kind: 'invasion',
        nameKey: 'event.ashen_raid.name',
        phase: 'running',
        wave: 2,
        waves: 3,
        mobsLeft: 6,
        endsAt: ENDS,
        remainingMs: 412_000,
      },
    ],
    [
      'invasion success',
      {
        id: 'event.gate_drill',
        kind: 'invasion',
        nameKey: 'event.gate_drill.name',
        phase: 'success',
        wave: 1,
        waves: 1,
        outcome: 'success',
      },
    ],
    [
      'invasion stopped',
      {
        id: 'event.gate_drill',
        kind: 'invasion',
        nameKey: 'event.gate_drill.name',
        phase: 'ended',
        wave: 1,
        waves: 1,
        outcome: 'stopped',
      },
    ],
    [
      'xp boost on',
      {
        id: XP_BOOST_EVENT_ID,
        kind: 'xp_boost',
        nameKey: XP_BOOST_NAME_KEY,
        phase: 'running',
        xpFactor: 2,
        xpSource: 'schedule',
        endsAt: ENDS,
        remainingMs: 3_600_000,
      },
    ],
    [
      'xp boost off',
      { id: XP_BOOST_EVENT_ID, kind: 'xp_boost', nameKey: XP_BOOST_NAME_KEY, phase: 'ended' },
    ],
  ])('accepts %s', (_name, message) => {
    expect(EventStateSchema.safeParse(message).success).toBe(true);
    expect(parseEventState(message)).toEqual(message);
  });

  it.each([
    ['unknown kind', { id: 'x', kind: 'boss', nameKey: 'k', phase: 'running' }],
    ['unknown phase', { id: 'x', kind: 'invasion', nameKey: 'k', phase: 'won' }],
    [
      'unknown outcome',
      { id: 'x', kind: 'invasion', nameKey: 'k', phase: 'ended', outcome: 'draw' },
    ],
    ['too many waves', { id: 'x', kind: 'invasion', nameKey: 'k', phase: 'running', waves: 21 }],
    ['negative mobs', { id: 'x', kind: 'invasion', nameKey: 'k', phase: 'running', mobsLeft: -1 }],
    [
      'factor below 1',
      { id: 'x', kind: 'xp_boost', nameKey: 'k', phase: 'running', xpFactor: 0.5 },
    ],
    [
      'factor above max',
      { id: 'x', kind: 'xp_boost', nameKey: 'k', phase: 'running', xpFactor: 11 },
    ],
    [
      'fractional endsAt',
      { id: 'x', kind: 'xp_boost', nameKey: 'k', phase: 'running', endsAt: 1.5 },
    ],
    ['extra field', { id: 'x', kind: 'xp_boost', nameKey: 'k', phase: 'ended', html: '<b>' }],
    ['missing nameKey', { id: 'x', kind: 'xp_boost', phase: 'ended' }],
  ])('rejects %s', (_name, message) => {
    expect(parseEventState(message)).toBeNull();
  });
});

describe('event_progress and event_reward', () => {
  it('accepts valid progress and rejects shares outside 0..1 or a bad id', () => {
    const ok = { id: 'event.ashen_raid', share: 0.125, eligible: true };
    expect(parseEventProgress(ok)).toEqual(ok);
    expect(EventProgressSchema.safeParse({ ...ok, share: 1.01 }).success).toBe(false);
    expect(EventProgressSchema.safeParse({ ...ok, share: -0.1 }).success).toBe(false);
    expect(parseEventProgress({ ...ok, id: 'xp_boost' })).toBeNull();
  });

  it('accepts a reward with at most maxRewardItems stacks', () => {
    const reward = {
      id: 'event.ashen_raid',
      nameKey: 'event.ashen_raid.name',
      xp: 300,
      sp: 30,
      currency: 120,
      items: [{ itemId: 'item.healing_draught', qty: 2 }],
    };
    expect(parseEventReward(reward)).toEqual(reward);
    expect(parseEventReward({ ...reward, items: [], itemsForfeited: true })).not.toBeNull();
    expect(parseEventReward({ ...reward, xp: 0, sp: 0, xpForfeited: true })).toMatchObject({
      xpForfeited: true,
    });
    expect(parseEventReward({ ...reward, xpForfeited: 'yes' })).toBeNull();
    const many = Array.from({ length: EVENT_LIMITS.maxRewardItems + 1 }, () => ({
      itemId: 'item.x',
      qty: 1,
    }));
    expect(EventRewardSchema.safeParse({ ...reward, items: many }).success).toBe(false);
    expect(EventRewardSchema.safeParse({ ...reward, xp: -1 }).success).toBe(false);
    expect(
      EventRewardSchema.safeParse({ ...reward, items: [{ itemId: 'item.x', qty: 0 }] }).success,
    ).toBe(false);
  });
});

describe('event ids', () => {
  it('match event.<snake_case>', () => {
    expect(EventIdSchema.safeParse('event.ashen_raid').success).toBe(true);
    for (const bad of [
      'ashen_raid',
      'event.',
      'event.Ashen',
      'event.ashen-raid',
      `event.${'a'.repeat(64)}`,
    ]) {
      expect(EventIdSchema.safeParse(bad).success, bad).toBe(false);
    }
  });
});

describe('GM event commands', () => {
  it('are part of the GM command union and parse as gm_command', () => {
    for (const payload of [
      { cmd: 'event_start', eventId: 'event.gate_drill' },
      { cmd: 'event_stop' },
      // R2.3.
      { cmd: 'event_stop', eventId: 'event.gate_drill' },
      { cmd: 'event_xp', factor: 1.5 },
      { cmd: 'event_xp', factor: null },
    ]) {
      expect(GmCommandSchema.safeParse(payload).success, JSON.stringify(payload)).toBe(true);
      expect(parseClientMessage('gm_command', payload).ok).toBe(true);
    }
  });

  it('reject malformed payloads', () => {
    for (const payload of [
      { cmd: 'event_start' },
      { cmd: 'event_start', eventId: 'gate_drill' },
      { cmd: 'event_stop', eventId: 'gate_drill' },
      { cmd: 'event_xp' },
      { cmd: 'event_xp', factor: 0.5 },
      { cmd: 'event_xp', factor: EVENT_LIMITS.maxXpFactor + 1 },
      { cmd: 'event_xp', factor: 'off' },
    ]) {
      expect(parseClientMessage('gm_command', payload).ok, JSON.stringify(payload)).toBe(false);
    }
  });

  it('extend the GM name, reject reason and success key lists at the end', () => {
    // M4.10 appends its admin commands after the M5.1 ones.
    const tail = GM_COMMAND_NAMES.slice(0, GM_COMMAND_NAMES.indexOf('who'));
    expect(tail.slice(-EVENT_GM_COMMAND_NAMES.length)).toEqual([...EVENT_GM_COMMAND_NAMES]);
    for (const [reason, value] of Object.entries(EVENT_GM_REJECT_REASONS)) {
      expect(GM_REJECT_REASONS[reason as keyof typeof GM_REJECT_REASONS]).toEqual(value);
    }
    for (const [cmd, key] of Object.entries(EVENT_GM_SUCCESS_KEYS)) {
      expect(GM_SUCCESS_KEYS[cmd as keyof typeof GM_SUCCESS_KEYS]).toBe(key);
    }
    expect(EVENT_GM_XP_OFF_KEY).toBe('ui.gm.result.event_xp_off');
  });
});

describe('event vocabulary and keys', () => {
  it('keeps the frozen lists', () => {
    // R2.3 `chain`.
    expect(EVENT_KINDS).toEqual(['invasion', 'xp_boost', 'chain']);
    expect(EVENT_PHASES).toEqual(['announced', 'running', 'success', 'failure', 'ended']);
    expect(EVENT_OUTCOMES).toEqual(['success', 'failure', 'stopped', 'aborted']);
    expect(INVENTORY_REASONS).toContain('event_reward');
  });

  it('system keys are notice.event.* and listed for content-build', () => {
    for (const key of Object.values(EVENT_SYSTEM_KEYS)) {
      expect(key).toMatch(/^notice\.event\.[a-z_]+$/);
      expect(EVENT_PROTOCOL_I18N_KEYS).toContain(key);
      expect(Object.values(SYSTEM_MESSAGE_KEYS)).not.toContain(key);
    }
    expect(EVENT_PROTOCOL_I18N_KEYS).toContain(XP_BOOST_NAME_KEY);
    expect(EVENT_SYSTEM_KEY_PARAMS).toEqual(['name']);
  });
});
