import { describe, expect, it } from 'vitest';
import {
  CLIENT_MESSAGE_RATE_LIMITS,
  CLIENT_MESSAGE_TYPES,
  ERROR_CODES,
  MOVE_REJECT_REASONS,
  PROTOCOL_LIMITS,
  PROTOCOL_VERSION,
  findErrorByCode,
  parseClientMessage,
  parseJoinOptions,
  type MobStateView,
  type PathMessage,
  type RunStateMessage,
  type ServerMessages,
} from './index';

const ITEM_UUID = '0b8e2c4a-6f1d-4c1e-9a7b-3d5f8e2a1c90';

describe('movement protocol (M2)', () => {
  it('accepts move_to without seq and stop with seq', () => {
    expect(parseClientMessage('move_to', { x: 1, z: 2 }).ok).toBe(true);
    expect(parseClientMessage('stop', { seq: 0xffff_ffff }).ok).toBe(true);
  });

  it('maps every move rejection reason to an error i18n key', () => {
    for (const { i18nKey } of Object.values(MOVE_REJECT_REASONS)) {
      expect(i18nKey).toMatch(/^error\./);
    }
  });
});

describe('running protocol (M4.5, v6)', () => {
  it('is protocol version 11 (M6: the one bump of M6, M6.1 and M6.3)', () => {
    expect(PROTOCOL_VERSION).toBe(11);
  });

  it('accepts set_run with a boolean only and no extra keys', () => {
    expect(parseClientMessage('set_run', { run: true }).ok).toBe(true);
    expect(parseClientMessage('set_run', { run: false }).ok).toBe(true);
    for (const payload of [{}, { run: 1 }, { run: 'true' }, { run: null }, { run: true, x: 1 }]) {
      const result = parseClientMessage('set_run', payload);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toEqual(ERROR_CODES.invalid_message);
    }
    expect(CLIENT_MESSAGE_RATE_LIMITS.set_run).toBe(4);
  });

  it('accepts move_to.run as an optional boolean only', () => {
    const withRun = parseClientMessage('move_to', { x: 1, z: 2, seq: 3, run: true });
    expect(withRun.ok).toBe(true);
    if (withRun.ok) expect(withRun.data).toEqual({ x: 1, z: 2, seq: 3, run: true });
    expect(parseClientMessage('move_to', { x: 1, z: 2, run: false }).ok).toBe(true);
    for (const run of [1, 'yes', null]) {
      expect(parseClientMessage('move_to', { x: 1, z: 2, run }).ok).toBe(false);
    }
    expect(CLIENT_MESSAGE_RATE_LIMITS.move_to).toBe(10);
  });

  it('types the S->C additions (compile-time shape guards)', () => {
    const runState: ServerMessages['run_state'] = {
      run: true,
      locked: false,
    } satisfies RunStateMessage;
    const retimed: PathMessage = { seq: 1, tick: 2, speed: 5, points: [0, 0, 1, 1], retimed: true };
    const mob: Pick<MobStateView, 'aggressive' | 'targetId'> = { aggressive: true, targetId: 0 };
    expect(runState.locked).toBe(false);
    expect(retimed.retimed).toBe(true);
    expect(mob).toEqual({ aggressive: true, targetId: 0 });
  });
});

describe('parseClientMessage', () => {
  const valid: Record<(typeof CLIENT_MESSAGE_TYPES)[number], unknown> = {
    move_to: { x: 12.5, z: -3, seq: 7 },
    stop: {},
    set_run: { run: true },
    target: { entityId: 7 },
    attack: { entityId: 7 },
    respawn: {},
    chat: { channel: 'say', text: '  Ahoj světe!  ' },
    gm_command: { cmd: 'mute', target: 'Bořivoj', minutes: 15 },
    block: { name: 'Bořivoj' },
    unblock: { name: 'Bořivoj' },
    report_player: { name: 'Bořivoj', category: 'spam' },
    steer: { angle: 16384, seq: 9 },
    sit: { sit: true },
    // M5 (inventory.ts)
    loot_pickup: { lootId: 42, seq: 3 },
    loot_pickup_nearest: {},
    item_equip: { instanceId: ITEM_UUID },
    item_unequip: { slot: 'right_hand', toSlot: 'bag:3' },
    item_move: { from: 'bag:0', to: 'bag:39' },
    item_destroy: { instanceId: ITEM_UUID },
    item_use: { instanceId: ITEM_UUID },
    // M7 (skills.ts)
    skill_use: { skillId: 'skill.heavy_blow', targetId: 7, seq: 3 },
    hotbar_set: { slot: 2, entry: { type: 'skill', id: 'skill.heavy_blow' } },
    // M4.10 (auto-loot.ts)
    set_auto_loot: { on: false },
    // M6.2 (travel.ts)
    waystone_travel: { to: 'rakosna', seq: 4 },
    // M6 (npc.ts)
    npc_interact: { npcId: 'npc.herbalist_vesna', seq: 5 },
    npc_choose: { npcId: 'npc.herbalist_vesna', node: 'first', option: 'shop' },
    npc_close: {},
    shop_buy: { npcId: 'npc.herbalist_vesna', itemId: 'item.healing_draught', qty: 5, total: 200 },
    shop_sell: {
      npcId: 'npc.herbalist_vesna',
      lines: [{ instanceId: ITEM_UUID, qty: 1 }],
      total: 6,
    },
    shop_buyback: { npcId: 'npc.herbalist_vesna', entryId: '12-0' },
    // M6.1
    quest_accept: { npcId: 'npc.reeve_matej', questId: 'quest.first_steps' },
    quest_turn_in: { npcId: 'npc.reeve_matej', questId: 'quest.first_steps' },
    quest_abandon: { questId: 'quest.first_steps' },
    quest_use: { objectId: 'wild_thyme' },
    // M6.5
    chest_put: {
      npcId: 'npc.innkeeper_hedvika',
      chest: 'own',
      lines: [{ instanceId: ITEM_UUID, qty: 3 }],
    },
    chest_take: { npcId: 'npc.innkeeper_hedvika', chest: 'shared', lines: [], gold: 50 },
    chest_move: {
      npcId: 'npc.innkeeper_hedvika',
      chest: 'own',
      from: 'chest:0',
      to: 'chest:7',
    },
    chest_sort: { npcId: 'npc.innkeeper_hedvika', chest: 'own' },
    set_look: { hideHead: true },
    // R2.4
    portal_use: { portalId: 'hlaska_up', seq: 8 },
    encounter_start: { id: 'encounter.kept_flame' },
    // R3
    branch_choose: { answer: 'stay' },
    branch_learn: { rank: 2 },
    // V3
    buckle_temper: { slot: 'chest', step: 1, total: 2500 },
    // D1
    party_invite: { name: 'HostTichýRys' },
    party_answer: { id: 7, yes: true },
    party_leave: {},
    party_remove: { member: 3 },
    party_step: { member: null },
    party_meet: { member: 3 },
    party_call: { call: 'hungry' },
    party_people: {},
    party_again: { names: ['Lada', 'Miki'] },
    // D2
    companion: { do: 'whistle' },
  };

  it.each(CLIENT_MESSAGE_TYPES)('accepts a valid %s message', (type) => {
    const result = parseClientMessage(type, valid[type]);
    expect(result.ok).toBe(true);
  });

  it('defines a rate limit for every message type', () => {
    expect(Object.keys(CLIENT_MESSAGE_RATE_LIMITS).sort()).toEqual(
      [...CLIENT_MESSAGE_TYPES].sort(),
    );
  });

  it('narrows data by type and trims chat text', () => {
    const result = parseClientMessage('chat', valid.chat);
    if (!result.ok) throw new Error('expected ok');
    expect(result.data.text).toBe('Ahoj světe!');
  });

  it('rejects unknown message types', () => {
    expect(parseClientMessage('teleport', { x: 0 })).toEqual({
      ok: false,
      error: ERROR_CODES.invalid_message,
    });
    expect(parseClientMessage('__proto__', {}).ok).toBe(false);
    // The M0 placeholder `use_skill` was removed in v9 (replaced by `skill_use`, M7).
    expect(parseClientMessage('use_skill', { skillId: 'skill.heavy_blow' }).ok).toBe(false);
  });

  it.each([
    ['move_to', { x: PROTOCOL_LIMITS.maxCoord + 1, z: 0 }],
    ['move_to', { x: Number.NaN, z: 0 }],
    ['move_to', { x: 1, z: 2, y: 3 }],
    ['move_to', { x: 1, z: 2, seq: -1 }],
    ['move_to', { x: 1, z: 2, seq: 1.5 }],
    ['stop', { seq: 2 ** 32 }],
    ['stop', { reason: 'tired' }],
    ['target', { entityId: -1 }],
    ['attack', { entityId: 1.5 }],
    ['skill_use', { skillId: 'Heavy Blow' }],
    ['item_equip', { instanceId: 'not-a-uuid' }],
    ['chat', { channel: 'whisper', text: 'hi' }],
    ['chat', { channel: 'local', text: 'hi' }],
    ['chat', { channel: 'say', text: '   ' }],
    ['chat', { channel: 'say', text: 'x'.repeat(PROTOCOL_LIMITS.maxChatLength + 1) }],
    ['chat', { channel: 'say', text: 'line\nbreak' }],
  ] as const)('rejects invalid %s payload %j', (type, payload) => {
    const result = parseClientMessage(type, payload);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toEqual(ERROR_CODES.invalid_message);
      expect(result.issues?.length).toBeGreaterThan(0);
    }
  });
});

const JOIN = {
  protocolVersion: PROTOCOL_VERSION,
  accessToken: 'header.payload.signature',
  characterId: ITEM_UUID,
};

describe('parseJoinOptions', () => {
  it('accepts the current protocol version with a token and a character id', () => {
    expect(parseJoinOptions({ ...JOIN, extra: 1 })).toEqual({ ok: true, data: JOIN });
  });

  it('accepts the optional resume flag of automatic rejoins', () => {
    expect(parseJoinOptions({ ...JOIN, resume: true })).toEqual({
      ok: true,
      data: { ...JOIN, resume: true },
    });
    expect(parseJoinOptions({ ...JOIN, resume: 'yes' }).ok).toBe(false);
  });

  it('accepts an optional content hash of 16 hex digits (v11)', () => {
    const contentHash = '0123456789abcdef';
    expect(parseJoinOptions({ ...JOIN, contentHash })).toEqual({
      ok: true,
      data: { ...JOIN, contentHash },
    });
    for (const bad of ['', '0123456789ABCDEF', '0123456789abcde', '0123456789abcdef0', 7, null]) {
      const result = parseJoinOptions({ ...JOIN, contentHash: bad });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toEqual(ERROR_CODES.invalid_message);
    }
  });

  it.each([
    { ...JOIN, accessToken: '' },
    { ...JOIN, characterId: 'not-a-uuid' },
    { protocolVersion: PROTOCOL_VERSION },
  ])('rejects malformed options %j as invalid_message (4002)', (options) => {
    const result = parseJoinOptions(options);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toEqual(ERROR_CODES.invalid_message);
  });

  it.each([
    undefined,
    null,
    {},
    { ...JOIN, protocolVersion: PROTOCOL_VERSION + 1 },
    { ...JOIN, protocolVersion: String(PROTOCOL_VERSION) },
  ])('rejects %j as outdated_client (4001)', (options) => {
    const result = parseJoinOptions(options);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(4001);
  });
});

describe('ERROR_CODES', () => {
  it('uses unique application close codes (4000-4999) and error.* i18n keys', () => {
    const errors = Object.values(ERROR_CODES);
    expect(new Set(errors.map((e) => e.code)).size).toBe(errors.length);
    for (const { code, i18nKey } of errors) {
      expect(code).toBeGreaterThanOrEqual(4000);
      expect(code).toBeLessThan(5000);
      expect(i18nKey).toMatch(/^error\.[a-z_]+$/);
    }
    expect(ERROR_CODES.outdated_client).toEqual({ code: 4001, i18nKey: 'error.outdated_client' });
  });

  it('finds errors by code', () => {
    expect(findErrorByCode(4001)).toBe(ERROR_CODES.outdated_client);
    expect(findErrorByCode(1000)).toBeUndefined();
  });
});
