import { NPC_ROLES } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { DialogueRow, QuestGroup } from './contracts';
import { ROLE_ICONS, heardKey, talkRows } from './dialogue-model';

const NPC = 'npc.armourer_bozena';
const options = [
  { id: 'gear', kind: 'goto', textKey: 'q_gear' },
  { id: 'bye', kind: 'end', textKey: 'bye' },
  { id: 'shop', kind: 'shop', textKey: 'shop' },
] as const;
const quest = (id: string, group: QuestGroup, enabled = true): DialogueRow => ({
  id,
  group,
  text: `Úkol ${id}`,
  state: 'Odevzdat',
  mark: enabled ? 'ready' : 'soon',
  strong: enabled,
  enabled,
});

describe('rows of the dialogue', () => {
  it('shop, then questions, leaving last without a number and without a group', () => {
    const rows = talkRows({ npcId: NPC, options: [...options] }, [], new Set());
    expect(rows.map(({ id, group, digit }) => [id, group, digit])).toEqual([
      ['shop', 'shop', 1],
      ['gear', 'ask', 2],
      ['bye', null, null],
    ]);
    expect(rows[0]).toMatchObject({ strong: true, state: { key: 'ui.npc.tag.shop' } });
  });

  it('M4.17: groups in the order story, side, contracts, shop, ask; numbers run through all', () => {
    const extension = [
      quest('daily', 'contracts'),
      quest('ready', 'side'),
      quest('later', 'side', false),
      quest('chapter', 'story'),
    ];
    const rows = talkRows({ npcId: NPC, options: [...options] }, extension, new Set());
    expect(rows.map(({ id, group, digit }) => [id, group, digit])).toEqual([
      ['chapter', 'story', 1],
      ['ready', 'side', 2],
      ['later', 'side', null],
      ['daily', 'contracts', 3],
      ['shop', 'shop', 4],
      ['gear', 'ask', 5],
      ['bye', null, null],
    ]);
    expect(rows[1]).toMatchObject({ mark: 'ready', text: { words: 'Úkol ready' } });
  });

  it('M4.17: the tenth row has the key 0, more rows have none', () => {
    const many = Array.from({ length: 12 }, (_, i) => quest(`q${i}`, 'side'));
    const digits = talkRows({ npcId: NPC, options: [] }, many, new Set()).map((row) => row.digit);
    expect(digits.slice(8)).toEqual([9, 10, null, null, null]);
  });

  it('marks a question asked before, of this person only', () => {
    const heard = new Set([heardKey(NPC, 'gear')]);
    const rowOf = (npcId: string) =>
      talkRows({ npcId, options: [...options] }, [], heard).find(({ id }) => id === 'gear');
    expect(rowOf(NPC)).toMatchObject({ heard: true, state: { key: 'ui.npc.heard' } });
    expect(rowOf('npc.other')).toMatchObject({ heard: false, state: null });
  });

  it('can always be left', () => {
    const rows = talkRows({ npcId: NPC, options: [] }, [], new Set());
    expect(rows).toMatchObject([{ kind: 'leave', text: { key: 'ui.npc.option.bye' } }]);
  });

  it('has an icon for every role', () => {
    expect(Object.keys(ROLE_ICONS).sort()).toEqual([...NPC_ROLES].sort());
  });
});
