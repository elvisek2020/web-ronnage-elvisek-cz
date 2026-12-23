import { describe, expect, it } from 'vitest';
import {
  CLIENT_MESSAGE_RATE_LIMITS,
  INVENTORY_MUTATION_RATE_LIMIT,
  parseClientMessage,
  QUEST_LIMITS,
  QUEST_REJECT_REASONS,
} from './index';

const NPC = 'npc.reeve_matej';
const QUEST = 'quest.first_steps';

describe('quest messages (M6.1, additive in v11)', () => {
  it.each([
    ['quest_accept', { npcId: NPC, questId: QUEST }],
    ['quest_accept', { npcId: NPC, questId: 'contract.wolf_watch' }],
    ['quest_accept', { npcId: NPC, questId: `quest.${'a'.repeat(QUEST_LIMITS.maxIdLength - 6)}` }],
    ['quest_turn_in', { npcId: NPC, questId: QUEST }],
    ['quest_turn_in', { npcId: NPC, questId: QUEST, choice: 'item.ashwood_staff' }],
    ['quest_abandon', { questId: QUEST }],
    ['quest_use', { objectId: 'wild_thyme' }],
  ] as const)('accepts %s %j', (type, payload) => {
    expect(parseClientMessage(type, payload)).toMatchObject({ ok: true, data: payload });
  });

  it.each([
    ['quest_accept', { questId: QUEST }],
    ['quest_accept', { npcId: NPC, questId: 'item.ashwood_staff' }],
    ['quest_accept', { npcId: NPC, questId: 'quest.First' }],
    ['quest_accept', { npcId: NPC, questId: `quest.${'a'.repeat(QUEST_LIMITS.maxIdLength)}` }],
    ['quest_accept', { npcId: NPC, questId: QUEST, level: 20 }],
    ['quest_turn_in', { npcId: NPC, questId: QUEST, choice: 'ashwood_staff' }],
    ['quest_turn_in', { npcId: NPC, questId: QUEST, choice: null }],
    ['quest_abandon', { npcId: NPC, questId: QUEST }],
    ['quest_use', { objectId: '' }],
    ['quest_use', { objectId: 'Wild Thyme' }],
    ['quest_use', { objectId: 'a'.repeat(QUEST_LIMITS.maxObjectIdLength + 1) }],
    ['quest_use', { objectId: 'wild_thyme', point: 2 }],
  ] as const)('rejects invalid %s payload %j', (type, payload) => {
    expect(parseClientMessage(type, payload).ok).toBe(false);
  });

  it('has its own rate limits; a hand-in also draws from the shared inventory budget', () => {
    expect(CLIENT_MESSAGE_RATE_LIMITS).toMatchObject({
      quest_accept: 3,
      quest_turn_in: 2,
      quest_abandon: 2,
      quest_use: 2,
    });
    expect(INVENTORY_MUTATION_RATE_LIMIT.types).toContain('quest_turn_in');
  });

  it('maps every refusal to its own text, except the two general ones', () => {
    for (const [reason, { i18nKey }] of Object.entries(QUEST_REJECT_REASONS)) {
      const general: Record<string, string> = {
        invalid: 'error.invalid_message',
        dead: 'error.you_are_dead',
      };
      expect(i18nKey).toBe(general[reason] ?? `error.quest_${reason}`);
    }
  });
});
