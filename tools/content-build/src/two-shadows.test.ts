/**
 * R3 (docs/milestones/R3.md §7.2): the words of chapter 8 and who greets how after an answer. Without an answer everybody says what he has always
 * said, and what was recorded stays recorded.
 */
import { resolve } from 'node:path';
import type { ContentBundle } from '@ronnage/content-schema';
import { startNodeOf, type ChainFacts, type DialogueFacts } from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkContent } from './index';

let content: ContentBundle;
let texts: Readonly<Record<string, string>>;
beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(JSON.stringify(result.issues.slice(0, 5)));
  content = result.bundle;
  texts = content.i18n.cs!;
}, 120_000);

const STORY = [
  'quest.black_watch',
  'quest.ninth_voice',
  'quest.what_they_burn',
  'quest.last_ember',
];
const TRIAL = 'quest.two_shadows';
const FIRE = 'event.foreign_fire';
const nodeOf = (person: string, more: Partial<DialogueFacts> = {}) =>
  startNodeOf(content.dialogues[`dialogue.${person}`]!, {
    level: 20,
    classId: 'class.warden',
    firstVisit: false,
    questsDone: new Set(STORY),
    ...more,
  });

describe('what people say about an answer', () => {
  const PEOPLE = {
    guard_hynek: 'ember',
    herbalist_vesna: 'after',
    warden_drahomira: 'ember',
    hermit_ignac: 'after',
  } as const;

  it.each(Object.entries(PEOPLE))(
    '%s has one line for each, and the old one without',
    (id, old) => {
      expect(nodeOf(id)).toBe(old);
      const lines = (['stay', 'go'] as const).map((answer) => {
        const node = nodeOf(id, { answer });
        const { nodes } = content.dialogues[`dialogue.${id}`]!;
        const own = nodes[node!]!;
        // The rows are those of the greeting it takes the place of.
        expect(own.options.map((row) => row.id)).toEqual(nodes[old]!.options.map((row) => row.id));
        return own.text_key;
      });
      expect(lines).toEqual([`npc_text.${id}.stays`, `npc_text.${id}.goes`]);
      // Nothing new is spoken.
      for (const key of lines) expect(Object.keys(content.voices!.lines)).not.toContain(key);
    },
  );

  it('what burns right now goes first', () => {
    const during = (person: string, state: ChainFacts) =>
      nodeOf(person, { answer: 'stay', events: new Map([[FIRE, state]]) });
    expect(during('hermit_ignac', { step: 'smoke', aftermath: null })).toBe('fire_open');
    expect(during('warden_drahomira', { step: 'store', aftermath: null })).toBe('store_after');
    expect(during('warden_drahomira', { step: null, aftermath: 'quiet_night' })).toBe(
      'quiet_night_after',
    );
  });

  it('Květa has one for everybody who finished the trial, but the road keeps its own', () => {
    const done = { questsDone: new Set([...STORY, TRIAL]) };
    expect(nodeOf('carter_kveta')).toBe('after');
    expect(nodeOf('carter_kveta', { answer: 'go' })).toBe('after');
    expect(nodeOf('carter_kveta', done)).toBe('shadows');
    expect(nodeOf('carter_kveta', { ...done, atStop: 'road' })).toBe('road');
  });
});

describe('the words of chapter 8', () => {
  const own = () =>
    Object.entries(texts).filter(([key]) =>
      /^(quest\.two_shadows|npc_text\.\w+\.(stays|goes|shadows)$|mob_call\.shadow_|skill\.shadow_|item\.candle)/.test(
        key,
      ),
    );

  it('no line of speech is longer than 240 characters', () => {
    expect(own().length).toBeGreaterThanOrEqual(40);
    expect(own().filter(([, text]) => text.length > 240)).toEqual([]);
  });

  it('nobody hears of a new profession, of an end for good or of a key', () => {
    const wrong = /povolání|umřel|umírá|zemřel|smrt|mrtv|kláves|\bmyš|klik/i;
    expect(own().filter(([, text]) => wrong.test(text))).toEqual([]);
  });

  it('the two shadows say the other half of the question', () => {
    const calls = (id: string) => content.mobs[id]!.appearance.person!.calls!;
    for (const [mob, first] of [
      ['mob.shadow_goes', 'A kdo půjde?'],
      ['mob.shadow_stays', 'A kdo zůstane?'],
    ] as const) {
      const { fight, end } = calls(mob);
      expect(texts[fight[0]!.text_key]).toBe(first);
      expect(texts[end!.text_key]).toMatch(/^Dobře\. Tak já /);
    }
  });
});
