/**
 * R2.2 (docs/milestones/R2.md §11, §14.2): the Popeláři of the real content; and two people of a band of their own put into a copy of it,
 * with every rule of mob-people.ts and of the shouts in voices.ts broken once.
 */
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { mobPeopleOf, voiceCatalogOf } from '@ronnage/content-schema';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkContent, formatIssues } from './index';

const REAL_CONTENT = resolve(import.meta.dirname, '../../../content');
const STOKER = 'mobs/test_stoker.yaml';
const SMOKER = 'mobs/test_smoker.yaml';

const template = (name: string, cls: string, chest: string) => `
id: mob.test_${name}
# A name that is there already.
name_key: mob.ash_foreman.name
level: 17
appearance:
  model: person
  color: '#4a4440'
  person:
    class: ${cls}
    body: slender
    hair: long
    hair_color: black
    beard: none
    skin_color: '#8d8078'
    worn: { chest: ${chest}, feet: item.ashen_boots }
    weapon: asset.weapon_oak_cudgel
    scarf: '#6f6a66'
    defeat: flee
    calls:
      fight: [{ text_key: mob_call.ash_raider_f.call1 }, { text_key: mob_call.ash_raider_f.call2 }]
      flee: { text_key: mob_call.ash_raider_f.flee }
stats: { hp: 775, mp: 0, patk: 46, pdef: 44, matk: 46, mdef: 35, atk_speed: 0.7, move_speed: 5, attack_range: 2 }
ai:
  type: aggressive
  aggro_range: 8
  leash_range: 30
  pack_call: { radius_m: 8, band: test_people }
  wander_m: 1.5
  skill_gap_s: 6
xp: 1
sp: 1
respawn_s: 35
`;

let dir: string;
const base = new Map<string, string>();

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ronnage-r22-'));
  await cp(REAL_CONTENT, dir, { recursive: true, filter: (src) => !src.includes('/dist') });
  const voices = await readFile(join(dir, 'voices.yaml'), 'utf8');
  base.set(STOKER, template('stoker', 'class.warden', 'item.ashen_armor'));
  base.set(SMOKER, template('smoker', 'class.rune_mage', 'item.ashen_robe'));
  base.set('voices.yaml', voices);
});
afterAll(() => rm(dir, { recursive: true, force: true }));

/** Checks the content with the two people; every edit replaces one piece of one of the new files. */
async function check(edits: readonly (readonly [file: string, from: string, to: string])[] = []) {
  const files = new Map(base);
  for (const [file, from, to] of edits) {
    const text = files.get(file)!;
    expect(text, file).toContain(from);
    files.set(
      file,
      text.replace(from, () => to),
    );
  }
  for (const [file, text] of files) await writeFile(join(dir, file), text, 'utf8');
  return checkContent(dir);
}
const issuesOf = async (...edits: (readonly [string, string, string])[]) =>
  (await check(edits)).issues.map(({ file, path, message }) => `${file} ${path}: ${message}`);

describe('creatures that are people', () => {
  it('are plain content: two new files, and the client finds them by their template', async () => {
    const result = await check();
    expect(result.issues).toEqual([]);
    if (!result.ok) return;
    const people = mobPeopleOf(result.bundle.mobs);
    expect(Object.keys(people)).toEqual(
      expect.arrayContaining(['mob.test_smoker', 'mob.test_stoker']),
    );
    expect(people['mob.test_stoker']).toMatchObject({ class: 'class.warden', defeat: 'flee' });
    expect(voiceCatalogOf(result.bundle)?.calls).toMatchObject({
      rules: result.bundle.voices!.calls,
      clips: { 'mob_call.ash_raider_f.call1': 'voices/ash_raider_f_call1.m4a' },
    });
  });

  it('wear what there is, where it belongs', async () => {
    const at = `${STOKER} appearance.person.`;
    expect(
      await issuesOf(
        [STOKER, 'class: class.warden', 'class: class.bard'],
        [STOKER, 'body: slender', 'body: round'],
        [STOKER, 'beard: none', 'beard: blue'],
        [STOKER, 'chest: item.ashen_armor', 'chest: item.ashen_boots'],
        [STOKER, 'feet: item.ashen_boots', 'feet: item.seven_league_boots'],
        [
          STOKER,
          'weapon: asset.weapon_oak_cudgel',
          'weapon: asset.creature_donkey\n    simple: toga',
        ],
      ),
    ).toEqual([
      `${at}class: unknown class "class.bard"`,
      `${at}body: unknown option "round" of body (content/appearance.yaml)`,
      `${at}beard: unknown option "blue" of beard (content/appearance.yaml)`,
      `${at}worn.chest: item.ashen_boots is not worn on chest`,
      `${at}worn.feet: unknown item "item.seven_league_boots"`,
      `${at}weapon: asset.creature_donkey has no gear mount (content/visuals/characters.yaml)`,
      `${at}simple: no class has the family "toga" (content/visuals/wardrobe.yaml)`,
    ]);
  });

  it('shout words the catalog and the voices know', async () => {
    const calls = `${STOKER} appearance.person.calls.`;
    expect(
      await issuesOf(
        [STOKER, 'mob_call.ash_raider_f.call1', 'mob_call.ash_raider_f.flee'],
        [STOKER, 'mob_call.ash_raider_f.call2', 'mob_call.no_such_voice.call1'],
        [
          STOKER,
          'flee: { text_key: mob_call.ash_raider_f.flee',
          'flee: { text_key: mob_call.ash_raider_f.call2',
        ],
      ),
    ).toEqual([
      `${calls}fight.0.text_key: must be mob_call.<voice>.call1 to call4`,
      `${calls}fight.1.text_key: i18n key "mob_call.no_such_voice.call1" is missing in i18n/cs.yaml`,
      `${calls}flee.text_key: must be mob_call.<voice>.flee`,
    ]);
    const other = await issuesOf(['voices.yaml', 'ash_raider_f.call1', 'ash_raider_f.call4']);
    expect(other).toEqual([
      // The clip lost its line.
      expect.stringMatching(/asset\.voice_ash_raider_f_call1 has no line/),
      expect.stringMatching(/ash_raider_f\.call4.*no creature shouts it/),
    ]);
    // A sentence beside a fight stands in its own place.
    expect(
      await issuesOf([
        STOKER,
        'flee: { text_key: mob_call.ash_raider_f.flee }',
        'lost: { text_key: mob_call.ash_raider_f.won }',
      ]),
    ).toEqual([`${calls}lost.text_key: must be mob_call.<voice>.lost`]);
    const changed = await issuesOf(['voices.yaml', 'Do ohně s tím!', 'Do vody s tím!']);
    expect(changed).toHaveLength(1);
    expect(changed[0]).toContain('no longer one piece of the text');
  });

  it('a band is more than one kind of creature', async () => {
    expect(await issuesOf([SMOKER, 'band: test_people', 'band: test_peple'])).toEqual([
      `${SMOKER} ai.pack_call.band: nobody else belongs to the band "test_peple"`,
      `${STOKER} ai.pack_call.band: nobody else belongs to the band "test_people"`,
    ]);
  });
});

describe('the Popeláři', () => {
  it('are six kinds of one band: they stand in pairs, pause between two skills, shout and run when they are beaten', async () => {
    const result = await checkContent(REAL_CONTENT);
    if (!result.ok) throw new Error(formatIssues(result.issues));
    const { mobs, skills, voices, i18n, zones, drop_tables: drops } = result.bundle;
    const band = Object.values(mobs).filter(({ ai }) => ai.pack_call?.band === 'ash_people');
    expect(band.map(({ id }) => id).sort()).toEqual([
      'mob.ash_bellringer',
      'mob.ash_brander',
      'mob.ash_master',
      'mob.ash_shieldbearer',
      'mob.ash_smoker',
      'mob.ash_stoker',
    ]);
    // R2.3: and four who carry the fire of the chain „Cizí oheň“, with a band of their own. R2.4: the guardian, who is alone. R3: two shadows. HN: Nikdo, who is none.
    // P2, P5: the Bdělí, four at home and four of the chain „Velká voda“.
    expect(Object.keys(mobPeopleOf(mobs))).toHaveLength(band.length + 4 + 1 + 2 + 4 + 4 + 1);
    for (const { id, level, appearance, ai, skills: own, drop_table } of band) {
      const { person } = appearance;
      expect([level >= 17 && level <= 19, person?.defeat, ai.wander_m], id).toEqual([
        true,
        'flee',
        1.5,
      ]);
      // Soot, never a colour of a player, and the scarf everybody of them throws away.
      expect(person!.scarf, id).toMatch(/^#/);
      expect(person!.worn.chest, id).toBeDefined();
      expect(ai.skill_gap_s, id).toBe(own.length > 0 ? 6 : undefined);
      expect(
        drops[drop_table!]!.groups.some(({ items }) =>
          items.some(({ item }) => item === 'item.sooty_scarf'),
        ),
        id,
      ).toBe(true);
      for (const { text_key } of [...person!.calls!.fight, person!.calls!.flee!]) {
        expect(voices!.lines[text_key], text_key).toBe(i18n.cs[text_key]);
      }
    }
    // Every cast of them can be left or broken, and the two that are no mark are gold.
    const used = [...new Set(band.flatMap(({ skills: own }) => own))].map((id) => skills[id]!);
    expect(used).toHaveLength(5);
    for (const { id, ground, interruptible, cast_time_s } of used) {
      expect(cast_time_s, id).toBeGreaterThanOrEqual(2);
      expect(ground !== undefined || interruptible === true, id).toBe(true);
    }
    const count = zones['zone.greenhollow']!.spawns.reduce((sum, spawn) => sum + spawn.count, 0);
    expect(count).toBe(1486 + 220 + 10); // and two rare ones in their lairs; P2: Odlivové mělčiny with Pan domácí, and ten crabs of Slaniska on the way there
  });

  it('are beaten, never killed: no text about them says that somebody dies', async () => {
    const texts = await readFile(join(REAL_CONTENT, 'i18n/cs.ashfolk.yaml'), 'utf8');
    const words = texts.replace(/^\s*#.*$/gm, '');
    expect(words).not.toMatch(/zabi[tjl]|zabij|zemř|umř|mrtv|smrt|zahyn/iu);
  });

  it('nobody of chapter 7 says more than 240 characters at once', async () => {
    const result = await checkContent(REAL_CONTENT);
    if (!result.ok) throw new Error(formatIssues(result.issues));
    const { i18n, quests } = result.bundle;
    const chapter = quests!.quests.filter((quest) => quest.chapter === 'who_fed_the_fire');
    const spoken = chapter.flatMap(({ id }) =>
      Object.entries(i18n.cs).filter(([key]) => key.startsWith(`${id}.`)),
    );
    expect(spoken.length).toBeGreaterThan(12);
    expect(spoken.filter(([, text]) => text.length > 240).map(([key]) => key)).toEqual([]);
  });
});
