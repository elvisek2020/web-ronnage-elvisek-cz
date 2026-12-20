import { describe, expect, it } from 'vitest';
import {
  CLIENT_MESSAGE_RATE_LIMITS,
  CLIENT_MESSAGE_TYPES,
  ERROR_CODES,
  PROTOCOL_LIMITS,
  PROTOCOL_VERSION,
  findErrorByCode,
  parseClientMessage,
  parseJoinOptions,
} from './index';

const ITEM_UUID = '0b8e2c4a-6f1d-4c1e-9a7b-3d5f8e2a1c90';

describe('parseClientMessage', () => {
  const valid: Record<(typeof CLIENT_MESSAGE_TYPES)[number], unknown> = {
    move_to: { x: 12.5, z: -3 },
    target: { entityId: 7 },
    attack: { entityId: 7 },
    use_skill: { skillId: 'skill.heavy_blow', targetId: 7 },
    pickup: { dropId: 42 },
    equip: { itemId: ITEM_UUID },
    unequip: { itemId: ITEM_UUID },
    shop_buy: { npcId: 3, templateId: 'item.healing_draught', qty: 5 },
    shop_sell: { npcId: 3, itemId: ITEM_UUID, qty: 1 },
    chat: { channel: 'local', text: '  Ahoj světe!  ' },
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
  });

  it.each([
    ['move_to', { x: PROTOCOL_LIMITS.maxCoord + 1, z: 0 }],
    ['move_to', { x: Number.NaN, z: 0 }],
    ['move_to', { x: 1, z: 2, y: 3 }],
    ['target', { entityId: -1 }],
    ['attack', { entityId: 1.5 }],
    ['use_skill', { skillId: 'Heavy Blow' }],
    ['equip', { itemId: 'not-a-uuid' }],
    ['shop_buy', { npcId: 3, templateId: 'item.healing_draught', qty: 0 }],
    ['shop_buy', { npcId: 3, templateId: 'item.healing_draught', qty: PROTOCOL_LIMITS.maxQty + 1 }],
    ['chat', { channel: 'whisper', text: 'hi' }],
    ['chat', { channel: 'local', text: '   ' }],
    ['chat', { channel: 'local', text: 'x'.repeat(PROTOCOL_LIMITS.maxChatLength + 1) }],
    ['chat', { channel: 'local', text: 'line\nbreak' }],
  ] as const)('rejects invalid %s payload %j', (type, payload) => {
    const result = parseClientMessage(type, payload);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toEqual(ERROR_CODES.invalid_message);
      expect(result.issues?.length).toBeGreaterThan(0);
    }
  });
});

describe('parseJoinOptions', () => {
  it('accepts the current protocol version', () => {
    expect(parseJoinOptions({ protocolVersion: PROTOCOL_VERSION })).toEqual({
      ok: true,
      data: { protocolVersion: PROTOCOL_VERSION },
    });
  });

  it.each([
    undefined,
    null,
    {},
    { protocolVersion: PROTOCOL_VERSION + 1 },
    { protocolVersion: '1' },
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
