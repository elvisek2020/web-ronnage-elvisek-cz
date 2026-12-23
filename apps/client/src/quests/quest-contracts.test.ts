import { describe, expect, it } from 'vitest';
import { npcIndexOfPickId, npcPickId } from '../npc/contracts';
import { NO_QUESTS, questObjectOfPickId, questObjectPickId } from './contracts';

describe('quest contracts of the client (M6.1)', () => {
  it('keeps the pick ids of objects apart from people, stones and entities', () => {
    expect([0, 7, 399].map((n) => questObjectOfPickId(questObjectPickId(n)))).toEqual([0, 7, 399]);
    for (const other of [npcPickId(0), npcPickId(40), -1, -256, 0, 12]) {
      expect(questObjectOfPickId(other)).toBeNull();
    }
    expect(npcIndexOfPickId(questObjectPickId(399))).toBeNull();
  });

  it('has an empty store for a build without quests', () => {
    expect(NO_QUESTS.who()).toBeNull();
    expect(NO_QUESTS.markOf('npc.smith')).toBeNull();
    expect(NO_QUESTS.openObjects()).toEqual([]);
  });
});
