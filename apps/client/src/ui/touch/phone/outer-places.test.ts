import type { SkillCatalog } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { ActionSlotModel } from '../../action-bar';
import {
  NOTHING_CHOSEN,
  outerRow,
  outerText,
  parseOuter,
  withOuter,
  type OuterWish,
} from './outer-places';

const place = (index: number, more: Partial<ActionSlotModel>) =>
  ({ index, skillId: null, locked: false, ...more }) as ActionSlotModel;
const catalog = {
  skills: {
    blow: { target: 'enemy', effects: [{ kind: 'damage' }] },
    cut: { target: 'enemy', effects: [{ kind: 'damage' }] },
    cry: { target: 'self', effects: [{ kind: 'buff' }] },
    breath: { target: 'self', effects: [{ kind: 'heal' }] },
  },
} as unknown as SkillCatalog;
const item = {} as NonNullable<ActionSlotModel['item']>;
const blow = place(1, { skillId: 'blow' });
const cry = place(2, { skillId: 'cry' });
const cut = place(3, { skillId: 'cut' });
const breath = place(4, { skillId: 'breath' });
const healing = place(7, { kind: 'item', draught: 'healing', item });
const mana = place(8, { kind: 'item', draught: 'mana', item });
const ALL = [blow, cry, cut, breath, healing, mana];
const wish = (over: Partial<OuterWish> = {}): OuterWish => ({
  models: ALL,
  under: ['blow'],
  catalog,
  isKnown: (id) => id in catalog.skills,
  chosen: NOTHING_CHOSEN,
  ...over,
});

describe('outer circles of a phone', () => {
  it('hold what heals and both draughts of the bar', () => {
    expect(outerRow(wish())).toEqual(['breath', 'healing', 'mana']);
  });

  it('never repeat what lies under the thumb, and take a blow when nothing heals', () => {
    expect(outerRow(wish({ models: [blow, cry, cut] }))).toEqual(['cut', null, null]);
    expect(outerRow(wish({ models: [breath, cut], under: ['breath'] }))[0]).toBe('cut');
  });

  it('leave a skill that is only pressed before a fight, or not learned yet, in the whole bar', () => {
    expect(outerRow(wish({ models: [blow, cry] }))[0]).toBeNull();
    const locked = place(4, { skillId: 'breath', locked: true });
    expect(outerRow(wish({ models: [locked], under: [] }))[0]).toBeNull();
  });

  it('keep what the player chose, also a skill the game would never offer', () => {
    const chosen = withOuter(wish(), 2, 'cry');
    expect(outerRow(wish({ chosen }))).toEqual(['breath', 'healing', 'cry']);
    // What he did not touch stays with the game.
    expect(chosen).toEqual([null, null, 'cry']);
  });

  it('change two circles with each other', () => {
    const chosen = withOuter(wish(), 0, 'mana');
    expect(outerRow(wish({ chosen }))).toEqual(['mana', 'healing', 'breath']);
    const back = withOuter(wish({ chosen }), 0, 'breath');
    expect(outerRow(wish({ chosen: back }))).toEqual(['breath', 'healing', 'mana']);
  });

  it('go on by themselves while a choice lies under the thumb or is not known', () => {
    const chosen = ['cut', null, null];
    expect(outerRow(wish({ chosen }))[0]).toBe('cut');
    expect(outerRow(wish({ chosen, under: ['cut'] }))[0]).toBe('breath');
    expect(outerRow(wish({ chosen: ['gone', null, null] }))[0]).toBe('breath');
    // A choice of the draught whose place left the bar.
    expect(outerRow(wish({ models: [breath], chosen: ['mana', null, null] }))).toEqual([
      'breath',
      null,
      null,
    ]);
  });

  it('are kept as text, broken text counts as nothing', () => {
    const row = ['cry', null, 'healing'];
    expect(parseOuter(outerText(row))).toEqual(row);
    for (const raw of [null, '', '{}', '{"v":1,"row":[1,2,3]}', '{"v":2,"row":[null,null,null]}'])
      expect(parseOuter(raw)).toEqual(NOTHING_CHOSEN);
  });
});
