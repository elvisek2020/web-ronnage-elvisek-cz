import { describe, expect, it } from 'vitest';
import {
  CHEST_CLIENT_MESSAGE_RATE_LIMITS,
  CHEST_CLIENT_MESSAGE_SCHEMAS,
  CHEST_LIMITS,
  CHEST_REJECT_REASONS,
  CLIENT_MESSAGE_RATE_LIMITS,
  INVENTORY_MUTATION_RATE_LIMIT,
  INVENTORY_REASONS,
  isClientMessageType,
  LOOK_CLIENT_MESSAGE_RATE_LIMITS,
  NPC_LIMITS,
  parseClientMessage,
  PROTOCOL_LIMITS,
  SetLookSchema,
} from './index';

const NPC = 'npc.innkeeper_hedvika';
const uuid = (n: number) => `0b8e2c4a-6f1d-4c1e-9a7b-${String(n).padStart(12, '0')}`;
const line = (n: number, qty = 1) => ({ instanceId: uuid(n), qty });
const { chest_put, chest_take, chest_move, chest_sort } = CHEST_CLIENT_MESSAGE_SCHEMAS;
const ok = (schema: { safeParse(value: unknown): { success: boolean } }, value: object) =>
  schema.safeParse({ npcId: NPC, chest: 'own', ...value }).success;

describe('chest messages (M6.5)', () => {
  it('takes what the window sends', () => {
    expect(ok(chest_put, { lines: [line(1), line(2, 30)] })).toBe(true);
    expect(ok(chest_put, { chest: 'shared', lines: [], gold: 250 })).toBe(true);
    expect(ok(chest_put, { lines: [{ ...line(1), to: 'chest:47' }] })).toBe(true);
    expect(ok(chest_take, { lines: [{ ...line(1), to: 'bag:0' }] })).toBe(true);
    expect(ok(chest_move, { from: 'chest:0', to: 'chest:9', qty: 3 })).toBe(true);
    expect(ok(chest_sort, {})).toBe(true);
  });

  it.each([
    ['nothing at all', { lines: [] }],
    ['the same thing twice', { lines: [line(1), line(1)] }],
    ['a place with several lines', { lines: [{ ...line(1), to: 'chest:1' }, line(2)] }],
    ['a place of the wrong side', { lines: [{ ...line(1), to: 'bag:1' }] }],
    ['a place that is no number', { lines: [{ ...line(1), to: 'chest:01' }] }],
    ['no pieces', { lines: [line(1, 0)] }],
    ['too many pieces', { lines: [line(1, PROTOCOL_LIMITS.maxQty + 1)] }],
    ['no money', { lines: [], gold: 0 }],
    ['half a coin', { lines: [], gold: 0.5 }],
    ['an unknown chest', { chest: 'guild', lines: [line(1)] }],
    ['somebody who is no person', { npcId: 'mob.wolf', lines: [line(1)] }],
    ['a stranger field', { lines: [line(1)], accountId: uuid(9) }],
  ])('refuses %s', (_, value) => {
    expect(ok(chest_put, value)).toBe(false);
  });

  it('moves only between two different places of the chest', () => {
    expect(ok(chest_move, { from: 'chest:3', to: 'chest:3' })).toBe(false);
    expect(ok(chest_move, { from: 'chest:3', to: 'bag:3' })).toBe(false);
    expect(ok(chest_move, { from: 'chest:3', to: `chest:${CHEST_LIMITS.maxSlots}` })).toBe(false);
  });

  it('carries at most 40 lines, below the 4 kB of the transport', () => {
    const lines = Array.from({ length: CHEST_LIMITS.maxLines }, (_, i) => line(i, 9_999));
    const message = {
      npcId: `npc.${'a'.repeat(NPC_LIMITS.maxIdLength - 4)}`,
      chest: 'shared',
      lines,
      gold: Number.MAX_SAFE_INTEGER,
    };
    expect(chest_put.safeParse(message).success).toBe(true);
    expect(JSON.stringify(message).length).toBeLessThan(4096);
    expect(ok(chest_put, { lines: [...lines, line(999)] })).toBe(false);
  });

  it('every refusal has a text, every move a reason and a share of the budget of the bag', () => {
    for (const { i18nKey } of Object.values(CHEST_REJECT_REASONS)) {
      expect(i18nKey).toMatch(/^error\.[a-z_.]+$/);
    }
    expect(INVENTORY_REASONS).toEqual(
      expect.arrayContaining(['chest_put', 'chest_take', 'chest_move']),
    );
    expect(INVENTORY_MUTATION_RATE_LIMIT.types).toEqual(
      expect.arrayContaining(Object.keys(CHEST_CLIENT_MESSAGE_SCHEMAS)),
    );
  });

  it.each([
    ['chests', CHEST_CLIENT_MESSAGE_RATE_LIMITS],
    ['look', LOOK_CLIENT_MESSAGE_RATE_LIMITS],
  ])('the messages of the %s are registered with their limits', (_, limits) => {
    expect(Object.keys(limits).every(isClientMessageType)).toBe(true);
    expect(CLIENT_MESSAGE_RATE_LIMITS).toMatchObject(limits);
  });
});

describe('other messages of M6.5', () => {
  it('set_look says exactly one thing', () => {
    expect(SetLookSchema.safeParse({ hideHead: true }).success).toBe(true);
    expect(SetLookSchema.safeParse({ hideHead: 1 }).success).toBe(false);
    expect(SetLookSchema.safeParse({}).success).toBe(false);
    expect(SetLookSchema.safeParse({ hideHead: true, hideChest: true }).success).toBe(false);
  });

  it('npc_interact can name the chest beside the person, nothing else', () => {
    const open = (value: unknown) =>
      parseClientMessage('npc_interact', { npcId: NPC, seq: 1, open: value }).ok;
    expect(open('chest')).toBe(true);
    expect(open('shop')).toBe(false);
  });
});
