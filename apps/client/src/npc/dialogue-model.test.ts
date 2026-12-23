import { NPC_ROLES } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { DialogueRow } from './contracts';
import { ROLE_ICONS, heardKey, talkRows } from './dialogue-model';

const NPC = 'npc.armourer_bozena';
const options = [
  { id: 'gear', kind: 'goto', textKey: 'q_gear' },
  { id: 'bye', kind: 'end', textKey: 'bye' },
  { id: 'shop', kind: 'shop', textKey: 'shop' },
] as const;
const quest = (id: string, enabled = true): DialogueRow => ({
  id,
  text: `Úkol ${id}`,
  state: 'Odevzdat',
  mark: enabled ? 'ready' : 'soon',
  strong: enabled,
  enabled,
});

describe('rows of the dialogue', () => {
  it('shop first with key 1, then questions, leaving last without a number', () => {
    const rows = talkRows({ npcId: NPC, options: [...options] }, [], new Set());
    expect(rows.map(({ id, digit }) => [id, digit])).toEqual([
      ['shop', 1],
      ['gear', 2],
      ['bye', null],
    ]);
    expect(rows[0]).toMatchObject({ strong: true, state: { key: 'ui.npc.tag.shop' } });
  });

  it('puts the rows of the extension between them; an unusable one has no number', () => {
    const extension = [quest('ready'), quest('later', false), quest('new')];
    const rows = talkRows({ npcId: NPC, options: [...options] }, extension, new Set());
    expect(rows.map(({ id, digit }) => [id, digit])).toEqual([
      ['shop', 1],
      ['ready', 2],
      ['later', null],
      ['new', 3],
      ['gear', 4],
      ['bye', null],
    ]);
    expect(rows[1]).toMatchObject({ mark: 'ready', text: { words: 'Úkol ready' } });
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
