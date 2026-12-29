/** Words of a fight that have their moment, over the real content: who says them, and that nobody says them too early. */
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  VOICE_MOMENTS,
  voiceCallOf,
  voiceCatalogOf,
  type ContentBundle,
} from '@ronnage/content-schema';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { checkContent } from './index';
import { AWAITED_VOICES } from './voices';

const REAL_CONTENT = resolve(import.meta.dirname, '../../../content');
let dir: string;
let bundle: ContentBundle;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ronnage-moments-'));
  await cp(REAL_CONTENT, dir, { recursive: true, filter: (src) => !src.includes('/dist') });
  const result = await checkContent(dir);
  if (!result.ok) throw new Error('the content has faults');
  bundle = result.bundle;
});
afterAll(() => rm(dir, { recursive: true, force: true }));

it('every one of the Popeláři has all three sentences, heard and read', () => {
  const { clips, rules } = voiceCatalogOf(bundle)!.calls!;
  expect(rules.moments!.radius_m).toBeGreaterThan(rules.radius_m);
  const people = Object.values(bundle.mobs).flatMap(({ appearance: { person }, id }) => {
    const voice = voiceCallOf(person?.calls?.fight[0]?.text_key ?? '')?.voice ?? '';
    return person?.calls && voice.startsWith('ash_') ? [{ id, voice, calls: person.calls }] : [];
  });
  expect(people).toHaveLength(10);
  for (const { calls, id, voice } of people) {
    for (const moment of VOICE_MOMENTS) {
      const key = `mob_call.${voice}.${moment}`;
      expect(calls[moment]?.text_key, id).toBe(key);
      expect(clips[key], key).toBe(`voices/${voice}_${moment}.m4a`);
    }
  }
});

it('all voices of a camp fit into the memory at once, or they would push each other out as long as the fight lasts', () => {
  const { calls, rules } = voiceCatalogOf(bundle)!;
  const camp = Object.keys(calls!.clips).filter((key) => key.startsWith('mob_call.ash_'));
  expect(camp).toHaveLength(22);
  expect(rules.keep_clips).toBeGreaterThanOrEqual(camp.length);
});

it('the guardian has a word for whoever fell, and nobody speaks of dying', () => {
  const { calls } = bundle.mobs['mob.kept_flame']!.appearance.person!;
  expect(calls).toMatchObject({ won: { text_key: 'mob_call.ember_guardian.won' } });
  expect(calls).not.toHaveProperty('lost');
  const said = Object.entries(bundle.voices!.lines).filter(([key]) => voiceCallOf(key));
  for (const [key, words] of said) expect(words, key).not.toMatch(/umř|umír|mrtv|zabi|smrt/i);
});

it('the stone knows its word in the first two phases and shouts it with the flood; „Pojď.“ only answers whoever taught it', () => {
  const { calls } = bundle.mobs['mob.word_stone']!.appearance;
  const { phases } = bundle.encounters!['encounter.one_word']!;
  const said = calls!.phases!.map(({ text_key }) => text_key);
  expect(said).toEqual(['mob_call.word_stone.call1', 'mob_call.word_stone.call1']);
  // The skill of the louder one belongs to the last phase alone.
  const [skill] = Object.keys(calls!.cast!);
  expect(phases.map(({ special }) => special?.skill === skill)).toEqual([false, false, true]);
  // „Pojď.“ is no word of the fight, and its object is the one of the quest that teaches it.
  const keys = [...calls!.fight, ...calls!.phases!, ...Object.values(calls!.cast!)].map(
    (one) => one!.text_key,
  );
  expect(keys).not.toContain('mob_call.word_stone.come');
  expect(Object.keys(calls!.used!)).toEqual(['stone_word']);
  const quests = Object.values(bundle.quests!.quests).filter((quest) =>
    JSON.stringify(quest.stages).includes('"object":"stone_word"'),
  );
  expect(quests.map(({ id }) => id)).toEqual(['quest.second_word']);
});

it('Soumar waits for his fight: his words are allowed without him, and once he speaks he has to say them all', async () => {
  expect([...AWAITED_VOICES]).toEqual(['pack_donkey']);
  expect(bundle.mobs).not.toHaveProperty(['mob.pack_donkey']);
  const file = join(dir, 'mobs/pack_donkey.yaml');
  const word = (call: string) => `{ text_key: mob_call.pack_donkey.${call} }`;
  const dream = await readFile(join(dir, 'mobs/dream_hlaska.yaml'), 'utf8');
  const write = (calls: string) =>
    writeFile(
      file,
      dream
        .replace('id: mob.dream_hlaska', 'id: mob.pack_donkey')
        .replace(
          "appearance: { model: fox, color: '#2a2422', scale: 1.3 }",
          `appearance:\n  model: donkey\n  color: '#2a2422'\n  scale: 3\n  calls: ${calls}`,
        ),
    );
  // Whether his shape makes sounds of its own is another question.
  const audio = join(dir, 'audio.yaml');
  const silent = '    - mob.dream_hlaska\n';
  const sounds = await readFile(audio, 'utf8');
  expect(sounds).toContain(silent);
  await writeFile(audio, sounds.replace(silent, `${silent}    - mob.pack_donkey\n`));
  const all = [word('call1'), word('call2'), word('call3')].join(', ');
  await write(`{ fight: [${all}], phases: [${all}], end: ${word('end')} }`);
  expect((await checkContent(dir)).issues).toEqual([]);
  await write(`{ fight: [${all}] }`);
  expect((await checkContent(dir)).issues.map(({ message }) => message)).toEqual([
    expect.stringMatching(/no creature shouts it/),
  ]);
});
