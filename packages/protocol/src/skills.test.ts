import { describe, expect, it } from 'vitest';
import {
  CAST_INTERRUPT_REASONS,
  CLIENT_MESSAGE_RATE_LIMITS,
  CLIENT_MESSAGE_TYPES,
  EFFECT_KINDS,
  HOTBAR_ACTIONS,
  HOTBAR_REJECT_REASONS,
  HOTBAR_SET_RATE_LIMIT,
  PROTOCOL_VERSION,
  SKILL_PROTOCOL_LIMITS,
  SKILL_REJECT_REASONS,
  SKILL_USE_RATE_LIMIT,
  parseClientMessage,
  type CombatEventMessage,
  type MobStateView,
  type PlayerStateView,
  type ServerMessages,
} from './index';

describe('skills protocol (M7, v9)', () => {
  it('is protocol version 10 (M4.10 bump)', () => {
    expect(PROTOCOL_VERSION).toBe(10);
  });

  it('appends skill_use and hotbar_set at the end of the client message list', () => {
    // M6.2 appends `waystone_travel` after these (travel.ts); keep the relative order.
    const at = CLIENT_MESSAGE_TYPES.indexOf('skill_use');
    expect(CLIENT_MESSAGE_TYPES.slice(at, at + 2)).toEqual(['skill_use', 'hotbar_set']);
    expect(CLIENT_MESSAGE_RATE_LIMITS.skill_use).toBe(SKILL_USE_RATE_LIMIT);
    expect(CLIENT_MESSAGE_RATE_LIMITS.hotbar_set).toBe(HOTBAR_SET_RATE_LIMIT);
  });

  it('validates skill_use', () => {
    const ok = (data: unknown) => parseClientMessage('skill_use', data).ok;
    expect(ok({ skillId: 'skill.heavy_blow' })).toBe(true);
    expect(ok({ skillId: 'skill.heavy_blow', targetId: 0, seq: 0xffff_ffff })).toBe(true);
    expect(ok({ skillId: 'item.healing_draught' })).toBe(false);
    expect(ok({ skillId: 'skill.Heavy' })).toBe(false);
    expect(ok({ skillId: `skill.${'a'.repeat(SKILL_PROTOCOL_LIMITS.maxSkillIdLength)}` })).toBe(
      false,
    );
    expect(ok({ skillId: 'skill.heavy_blow', targetId: -1 })).toBe(false);
    expect(ok({ skillId: 'skill.heavy_blow', targetId: 1.5 })).toBe(false);
    expect(ok({ skillId: 'skill.heavy_blow', seq: 2 ** 32 })).toBe(false);
    expect(ok({ skillId: 'skill.heavy_blow', extra: 1 })).toBe(false);
    expect(ok({})).toBe(false);
  });

  it('validates hotbar_set (0-based slot, action or skill entry, null clears)', () => {
    const ok = (data: unknown) => parseClientMessage('hotbar_set', data).ok;
    expect(ok({ slot: 0, entry: { type: 'action', id: 'attack' } })).toBe(true);
    expect(ok({ slot: 1, entry: { type: 'action', id: 'sit' } })).toBe(true);
    expect(ok({ slot: 4, entry: { type: 'skill', id: 'skill.iron_skin' } })).toBe(true);
    expect(ok({ slot: SKILL_PROTOCOL_LIMITS.maxHotbarSlots - 1, entry: null })).toBe(true);
    expect(ok({ slot: SKILL_PROTOCOL_LIMITS.maxHotbarSlots, entry: null })).toBe(false);
    expect(ok({ slot: -1, entry: null })).toBe(false);
    expect(ok({ slot: 0.5, entry: null })).toBe(false);
    expect(ok({ slot: 0 })).toBe(false);
    expect(ok({ slot: 0, entry: { type: 'action', id: 'dance' } })).toBe(false);
    expect(ok({ slot: 0, entry: { type: 'skill', id: 'attack' } })).toBe(false);
    // M4.10 (protocol v10, hotbar-items.ts): item templates are entries; never the currency.
    expect(ok({ slot: 0, entry: { type: 'item', id: 'item.healing_draught' } })).toBe(true);
    expect(ok({ slot: 0, entry: { type: 'item', id: 'currency.gold' } })).toBe(false);
    expect(ok({ slot: 0, entry: { type: 'item', id: 'skill.heavy_blow' } })).toBe(false);
    expect(ok({ slot: 0, entry: { type: 'skill', id: 'skill.x', extra: 1 } })).toBe(false);
    expect(HOTBAR_ACTIONS).toEqual(['attack', 'sit']);
  });

  it('maps every rejection reason to an error i18n key', () => {
    for (const { i18nKey } of [
      ...Object.values(SKILL_REJECT_REASONS),
      ...Object.values(HOTBAR_REJECT_REASONS),
    ]) {
      expect(i18nKey).toMatch(/^error\./);
    }
    expect(Object.keys(SKILL_REJECT_REASONS)).toContain('out_of_range');
    expect(CAST_INTERRUPT_REASONS).toContain('moved');
    expect(EFFECT_KINDS).toEqual(['buff', 'debuff', 'dot', 'hot']);
  });

  it('types the S->C additions and the state fields (compile-time shape guards)', () => {
    const cooldowns: ServerMessages['cooldowns'] = {
      gcdMs: 800,
      gcdTotalMs: 1000,
      entries: [{ skillId: 'skill.heavy_blow', remainingMs: 5200, totalMs: 6000 }],
    };
    const effects: ServerMessages['effects'] = {
      entity: 7,
      list: [{ skillId: 'skill.iron_skin', kind: 'buff', remainingMs: 9000, totalMs: 10_000 }],
      moveFactor: 1,
    };
    const hotbar: ServerMessages['hotbar'] = {
      slots: [{ type: 'action', id: 'attack' }, { type: 'action', id: 'sit' }, null, null, null],
    };
    const hit: CombatEventMessage = {
      src: 1,
      dst: 2,
      skill: 'skill.heavy_blow',
      dmg: 30,
      crit: false,
      miss: false,
      killed: false,
    };
    const heal: CombatEventMessage = { ...hit, dmg: 12, heal: true, periodic: true };
    const player: Pick<PlayerStateView, 'casting' | 'castMs' | 'targetId'> = {
      casting: 'skill.spark_rune',
      castMs: 1500,
      targetId: 9,
    };
    const mob: Pick<MobStateView, 'casting' | 'castMs'> = { casting: '', castMs: 0 };
    expect(cooldowns.entries).toHaveLength(1);
    expect(effects.list[0]?.kind).toBe('buff');
    expect(hotbar.slots).toHaveLength(5);
    expect(heal.heal).toBe(true);
    expect(player.castMs).toBe(1500);
    expect(mob.casting).toBe('');
  });
});
