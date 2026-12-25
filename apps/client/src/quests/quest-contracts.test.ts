import { describe, expect, it } from 'vitest';
import { NO_QUESTS } from './contracts';
import { PICK_IDS } from '../render/pick-ids';

describe('quest contracts of the client (M6.1)', () => {
  it('keeps the pick ids of objects apart from people, stones and entities', () => {
    expect(
      [0, 7, 399].map((n) => PICK_IDS.questObject.indexOf(PICK_IDS.questObject.id(n))),
    ).toEqual([0, 7, 399]);
    for (const other of [PICK_IDS.person.id(0), PICK_IDS.person.id(40), -1, -256, 0, 12]) {
      expect(PICK_IDS.questObject.indexOf(other)).toBeNull();
    }
    expect(PICK_IDS.person.indexOf(PICK_IDS.questObject.id(399))).toBeNull();
  });

  it('has an empty store for a build without quests', () => {
    expect(NO_QUESTS.who()).toBeNull();
    expect(NO_QUESTS.markOf('npc.smith')).toBeNull();
    expect(NO_QUESTS.openObjects()).toEqual([]);
  });
});
