/**
 * M6.5 (docs/milestones/M6.5.md §3): chests, people who walk and spoken greetings. Each rule has a broken copy of the real
 * content, as in npcs.test.ts. The rules for walkers are tried on one more, put before those of the content.
 */
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  CHEST_CONTENT_LIMITS,
  npcGuideOf,
  voiceCatalogOf,
  type ContentBundle,
} from '@ronnage/content-schema';
import { CHEST_LIMITS } from '@ronnage/protocol';
import { walkLengthM, walkPoseAt } from '@ronnage/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { checkContent, formatIssues } from './index';
import { blockedOn, walkGroundOf } from './maps/walk-routes';
import { PEOPLE_WITHOUT_VOICE, peopleWithoutVoice } from './people-without-art';
import { silentVoiceLines, unrecordedGreetings } from './voices';

const REAL_CONTENT = resolve(import.meta.dirname, '../../../content');
const ZONE = 'zones/greenhollow.yaml';

const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** `from` null = a new file with the text `to`; otherwise EVERY `from` is replaced. */
type Edit = readonly [file: string, from: string | null, to: string];

async function contentWith(edits: readonly Edit[]) {
  const dir = await mkdtemp(join(tmpdir(), 'ronnage-m65-'));
  tempDirs.push(dir);
  await cp(REAL_CONTENT, dir, { recursive: true, filter: (src) => !src.includes('/dist') });
  for (const [file, from, to] of edits) {
    if (from === null) {
      await writeFile(join(dir, file), to, 'utf8');
      continue;
    }
    const source = await readFile(join(dir, file), 'utf8');
    expect(source, file).toContain(from);
    await writeFile(
      join(dir, file),
      source.replaceAll(from, () => to),
      'utf8',
    );
  }
  return checkContent(dir);
}
const issuesOf = async (edits: readonly Edit[]): Promise<string[]> =>
  (await contentWith(edits)).issues.map(({ file, path, message }) => `${file} ${path}: ${message}`);
async function bundleOf(edits: readonly Edit[]): Promise<ContentBundle> {
  const result = await contentWith(edits);
  if (!result.ok) throw new Error(formatIssues(result.issues));
  return result.bundle;
}

// --- people who walk ------------------------------------------------------------------------------

/** Who walks in the content. */
const WALKERS = [
  'npc.carter_kveta',
  'npc.courier_bohous',
  'npc.gatherer_tonka',
  'npc.night_watch_lampert',
  'npc.patrol_slavek',
  'npc.salter_vilem',
];
const WALKER = 'npc.test_carter';
const ROUTE = `route:
      speed_mps: 1.8
      name_key: route.test_carter
      stops:
        - { id: lipovec, x: 82, z: 132, face: { x: 88, z: 136 }, name_key: area.greenhollow.town }
        - { id: hut, x: 461, z: 131, face: { x: 468, z: 136 }, name_key: area.greenhollow.smolna_hut }
      trips:
        - { to: hut, departs: 6 }
        - { to: lipovec, departs: 8.5 }
      companion: { kind: animal, model: donkey, behind_m: 2.2 }`;
const PERSON = `id: ${WALKER}
name_key: npc.test_carter.name
role: traveller
role_key: npc.test_carter.role
look: { outfit: peasant, color: '#6f9448', appearance: { hair: long } }
dialogue: dialogue.test_carter
`;
const DIALOGUE = `id: dialogue.test_carter
start:
  - { when: { at_stop: road }, node: road }
  - { node: first }
nodes:
  first:
    text_key: npc_text.test_carter.first
    options: &hub
      - { id: bye, kind: end, text_key: ui.npc.option.bye }
  road: { text_key: npc_text.test_carter.road, options: *hub }
`;
const TEXTS = `npc.test_carter: { name: Květa, role: Formanka }
npc_text.test_carter: { first: Zastavit umí., road: Rozjet se je horší. }
route.test_carter: mezi Lipovcem a Smolnou hutí
`;
/** The real content with a carter between Lipovec and Smolná huť; `change` breaks one of her files. */
const carter = (
  change: { route?: [string, string]; person?: [string, string]; dialogue?: [string, string] } = {},
): Edit[] => {
  const changed = (text: string, edit: [string, string] | undefined) => {
    if (edit) expect(text).toContain(edit[0]);
    return edit ? text.replace(edit[0], () => edit[1]) : text;
  };
  const row = `npcs:
  - npc: ${WALKER}
    x: 82
    z: 132
    face: { x: 88, z: 136 }
    ${changed(ROUTE, change.route)}
`;
  return [
    ['npcs/test_carter.yaml', null, changed(PERSON, change.person)],
    ['dialogues/test_carter.yaml', null, changed(DIALOGUE, change.dialogue)],
    ['i18n/cs.test.yaml', null, TEXTS],
    [ZONE, 'npcs:\n  # Lipovec\n', `${row}  # Lipovec\n`],
  ];
};
const at = (path: string, message: string | RegExp): unknown =>
  message instanceof RegExp
    ? expect.stringMatching(new RegExp(`^${ZONE} npcs\\.0${path}: ${message.source}`))
    : `${ZONE} npcs.0${path}: ${message}`;

describe('people who walk (M6.5)', () => {
  it('are six: they never leave their way, never jump and rest long enough to be met at a stop', async () => {
    const bundle = await bundleOf([]);
    expect(Object.keys(bundle.walks!)).toEqual(WALKERS);
    const map = bundle.maps['map.greenhollow']!;
    const { npcs } = bundle.zones['zone.greenhollow']!;
    const ground = walkGroundOf(map, []);
    for (const [id, plan] of Object.entries(bundle.walks!)) {
      const speed = npcs.find(({ npc }) => npc === id)!.route!.speed_mps;
      // Slower or faster and the feet slide (ADR 0085).
      expect(speed, id).toBeGreaterThanOrEqual(1.4);
      expect(speed, id).toBeLessThanOrEqual(1.7);
      const problems: string[] = [];
      let last = walkPoseAt(plan, 0);
      let resting = 0;
      // One whole day in steps of a tenth of a second, over midnight.
      for (let ms = 100; ms <= plan.cycle_ms + 60_000; ms += 100) {
        const pose = walkPoseAt(plan, ms);
        const step = Math.hypot(pose.x - last.x, pose.z - last.z);
        if (step > speed * 0.1 + 0.001) problems.push(`${ms}: ${step.toFixed(2)} m in one step`);
        if (!ground.free(pose.x, pose.z)) problems.push(`${ms}: ${pose.x}, ${pose.z} is not free`);
        if (pose.stop !== null) resting += 100;
        last = pose;
      }
      expect(problems.slice(0, 5), id).toEqual([]);
      // Somebody who waits at a stop meets it: nobody is on the road for more than two thirds of the day.
      expect(resting / plan.cycle_ms, id).toBeGreaterThan(1 / 3);
      plan.legs.forEach((leg, i) => {
        const next = plan.legs[(i + 1) % plan.legs.length]!;
        const stay = (next.depart_ms - leg.arrive_ms + plan.cycle_ms) % plan.cycle_ms;
        expect(stay, `${id} at ${leg.to}`).toBeGreaterThanOrEqual(30_000);
      });
    }
    // Somebody is on the road at any hour, by day at least two.
    for (let hour = 0; hour < 24; hour += 0.5) {
      const moving = Object.values(bundle.walks!).filter(
        (plan) => walkPoseAt(plan, (hour / 24) * plan.cycle_ms).moving,
      );
      const least = hour >= 7 && hour < 19 ? 2 : 0;
      expect(moving.length, `${hour} h`).toBeGreaterThanOrEqual(least);
    }
  });

  it('get a way over free ground and the times of the game day in the bundle and in the guide', async () => {
    const bundle = await bundleOf(carter());
    const plan = bundle.walks![WALKER]!;
    expect(Object.keys(bundle.walks!)).toEqual([...WALKERS, WALKER]);
    expect(plan).toMatchObject({ cycle_ms: 2_880_000, min_stay_ms: 10_000 });
    expect(plan.stops.map(({ id }) => id)).toEqual(['lipovec', 'hut']);
    expect(plan.legs.map(({ from, to, depart_ms }) => [from, to, depart_ms])).toEqual([
      ['lipovec', 'hut', 720_000],
      ['hut', 'lipovec', 1_020_000],
    ]);
    const map = bundle.maps['map.greenhollow']!;
    const zone = bundle.zones['zone.greenhollow']!;
    const people = zone.npcs.filter(({ route }) => !route);
    const ground = walkGroundOf(
      map,
      people.map(({ x, z }) => ({ x, z, radius: 2 })),
    );
    for (const { path, arrive_ms, depart_ms } of plan.legs) {
      const length = walkLengthM(path);
      // Measured by hand in the design: 383 m on a coarser line.
      expect(length).toBeGreaterThan(375);
      expect(length).toBeLessThan(390);
      expect((length / (arrive_ms - depart_ms)) * 1000).toBeCloseTo(1.8, 2);
      expect(path.length).toBeLessThan(26);
      for (let i = 1; i < path.length; i++) {
        const [a, b] = [path[i - 1]!, path[i]!].map(([x, z]) => ({ x, z }));
        expect(blockedOn(ground, a!, b!)).toBeNull();
      }
    }
    // At eight in the evening she is at home, at half past six between the two.
    expect(walkPoseAt(plan, (20 / 24) * plan.cycle_ms)).toMatchObject({
      x: 82,
      z: 132,
      stop: 'lipovec',
    });
    expect(walkPoseAt(plan, (6.5 / 24) * plan.cycle_ms)).toMatchObject({ moving: true, leg: 0 });

    const entries = npcGuideOf(bundle).zones['zone.greenhollow']!;
    expect(
      entries
        .filter(({ walk }) => walk)
        .map(({ id }) => id)
        .sort(),
    ).toEqual([...WALKERS, WALKER].sort());
    expect(entries[0]!.walk).toEqual({
      plan,
      nameKey: 'route.test_carter',
      stopKeys: { lipovec: 'area.greenhollow.town', hut: 'area.greenhollow.smolna_hut' },
      companion: { kind: 'animal', model: 'donkey', behindM: 2.2 },
    });
  });

  it('have a day that fits together (schema)', async () => {
    const route = (from: string, to: string) => issuesOf(carter({ route: [from, to] }));
    const zone = (path: string, message: string): unknown =>
      expect.stringContaining(`${path}: ${message}`);
    expect(await route('{ to: lipovec,', '{ to: nowhere,')).toContainEqual(
      zone('npcs.0.route.trips.1.to', 'unknown stop "nowhere"'),
    );
    expect(
      await route('{ to: lipovec, departs: 8.5 }', '{ to: lipovec, departs: 5 }'),
    ).toContainEqual(zone('npcs.0.route.trips.1.departs', 'must be later than the trip before'));
    expect(await route('\n        - { to: lipovec, departs: 8.5 }', '')).toEqual(
      expect.arrayContaining([
        zone('npcs.0.route.trips.0.to', 'the day must end at the first stop "lipovec"'),
        zone('npcs.0.route.stops.0.id', 'no trip goes to "lipovec"'),
      ]),
    );
    expect(await route('{ to: hut, departs: 6 }', '{ to: lipovec, departs: 6 }')).toContainEqual(
      zone('npcs.0.route.trips.0.to', 'it is at "lipovec" already'),
    );
    expect(await route('id: hut', 'id: road')).toContainEqual(
      zone('npcs.0.route.stops.1.id', '"road" is not a stop'),
    );
    expect(await route('speed_mps: 1.8', 'speed_mps: 3')).toContainEqual(
      expect.stringMatching(/npcs\.0\.route\.speed_mps: Too big/),
    );
  });

  it('stay long enough, find a way and keep away from creatures', async () => {
    const route = (from: string, to: string) => issuesOf(carter({ route: [from, to] }));
    // 380 m take 211 s = 1.8 hours of the game.
    expect(await route('departs: 8.5', 'departs: 7.8')).toEqual([
      at(
        '.route.trips.1.departs',
        /stays \d s at "hut" \(min 10 s\): 6:00 "lipovec" → "hut" 7:4\d, 7:48 "hut" → "lipovec" 9:3\d$/,
      ),
    ]);
    // (36, 111) is inside of a house of Lipovec.
    expect(
      await route('{ to: hut, departs: 6 }', '{ to: hut, departs: 6, via: [{ x: 36, z: 111 }] }'),
    ).toEqual([at('.route.trips.0', '(36, 111) has no 0.6 m of free ground around it')]);
    // The hut around the corner: the donkey would still stand at the stop before it.
    expect(await route('x: 461, z: 131', 'x: 86, z: 132')).toContainEqual(
      at('.route.trips.0', /only 4\.\d m from "lipovec" to "hut" \(min 8 m\)$/),
    );
    // Over the heath, where the vipers live.
    expect(
      await route(
        '{ to: hut, departs: 6 }',
        '{ to: hut, departs: 1, via: [{ x: 197, z: 321 }, { x: 205, z: 380 }] }',
      ),
    ).toContainEqual(
      at(
        '.route.trips.0',
        /passes [\d.]+ m from the sight of mob\.\w+ at \(\d+, \d+\) \(min 6 m\)$/,
      ),
    );
  });

  it('stand well at every stop', async () => {
    const route = (from: string, to: string) => issuesOf(carter({ route: [from, to] }));
    // Two metres beside Jarmil.
    expect(await route('x: 461, z: 131', 'x: 463, z: 123')).toContainEqual(
      expect.stringMatching(
        /npc\.woodcutter_jarmil is 2\.0 m from npc\.test_carter \(stop "hut"\) \(min 4 m\)$/,
      ),
    );
    expect(await route('id: lipovec, x: 82', 'id: lipovec, x: 83')).toContainEqual(
      at('.route.stops.0', `the first stop must be the place of ${WALKER} itself (x, z, face)`),
    );
    expect(await route('x: 461, z: 131', 'x: 36, z: 111')).toContainEqual(
      at('.route.stops.1', `${WALKER} (stop "hut") is not on walkable ground`),
    );
  });

  it('wear nothing stiff, carry nothing upright and have no things around', async () => {
    const person = (from: string, to: string) => issuesOf(carter({ person: [from, to] }));
    expect(
      await person('appearance:', 'wear: [{ piece: skirt }, { piece: shawl }], appearance:'),
    ).toEqual([at('.route', `${WALKER} wears "skirt", which is made for people who stand`)]);
    expect(await person('appearance:', 'weapon: asset.staff_walk, appearance:')).toEqual([
      at('.route', `${WALKER} carries "asset.staff_walk", which is made for people who stand`),
    ]);
    expect(await person('dialogue:', 'kit: wagon\ndialogue:')).toEqual([
      at('.route', `${WALKER} has the kit "wagon": things do not walk`),
    ]);
    const companion =
      "{ kind: person, look: { outfit: ranger, color: '#5d6b7a', weapon: asset.weapon_spear, appearance: {} }, behind_m: 2 }";
    expect(
      await issuesOf(
        carter({ route: ['{ kind: animal, model: donkey, behind_m: 2.2 }', companion] }),
      ),
    ).toEqual([
      at(
        '.route.companion.look',
        'carries "asset.weapon_spear", which is made for people who stand',
      ),
    ]);
  });

  it('hold nothing that needs a place: no chest, no board, no main quest, no settlement', async () => {
    expect(
      await issuesOf([
        ...carter({
          person: ['dialogue:', 'chest: true\ndialogue:'],
          dialogue: [
            '- { id: bye,',
            '- { id: chest, kind: chest, text_key: ui.npc.option.chest }\n      - { id: bye,',
          ],
        }),
      ]),
    ).toContainEqual(at('.route', `${WALKER} keeps the chests: a keeper never walks`));
    const quests = await issuesOf([
      ...carter(),
      ['quests/chapter_1.yaml', 'giver: npc.reeve_matej', `giver: ${WALKER}`],
      ['quests/contracts.yaml', 'npc: npc.woodcutter_jarmil', `npc: ${WALKER}`],
    ]);
    expect(quests).toContainEqual(
      at('.route', /npc\.test_carter gives the main quest quest\.\w+: the story/),
    );
    expect(quests).toContainEqual(
      at('.route', /npc\.test_carter keeps the board "\w+": a board stands/),
    );
    // Jarmil leaves, the carter comes by now and then: that is nobody.
    const jarmil = '- { npc: npc.woodcutter_jarmil, x: 465, z: 123, face: { x: 470, z: 132 } }';
    expect(await issuesOf([...carter(), [ZONE, jarmil, '']])).toContainEqual(
      expect.stringMatching(/town "smolna_hut" has no NPC within 40 m$/),
    );
  });

  it('need their rules, the day, and stops that the dialogue knows', async () => {
    const balance = await readFile(join(REAL_CONTENT, 'balance.yaml'), 'utf8');
    const walk = /\n {2}walk:\n(?: {4}\w+: [\d.]+\n)+/.exec(balance)![0];
    const without = await issuesOf([...carter(), ['balance.yaml', walk, '\n']]);
    expect(without).toHaveLength(WALKERS.length + 1);
    expect(without[0]).toEqual(at('.route', 'balance.yaml needs npc.walk, somebody walks'));
    const file = 'dialogues/test_carter.yaml';
    expect(await issuesOf(carter({ dialogue: ['at_stop: road', 'at_stop: hut'] }))).toEqual([]);
    expect(await issuesOf(carter({ dialogue: ['at_stop: road', 'at_stop: moon'] }))).toEqual([
      `${file} start.0.when.at_stop: ${WALKER} has no stop "moon": never true`,
    ]);
    expect(
      await issuesOf([
        ['dialogues/smith_radim.yaml', '{ first_visit: true }', '{ at_stop: road }'],
      ]),
    ).toEqual([
      'dialogues/smith_radim.yaml start.0.when.at_stop: npc.smith_radim does not walk: never true',
    ]);
  });
});

// --- chests ---------------------------------------------------------------------------------------

/** The ten keepers of the design and the one of Brodec (P1). */
const KEEPERS = [
  'innkeeper_hedvika',
  'armourer_johana',
  'captain_rostislav',
  'quartermaster_jitka',
  'innkeeper_matous',
  'woodcutter_jarmil',
  'scout_vit',
  'trader_salomena',
  'trader_blazena',
  'trader_zora',
  'tide_keeper_cenek',
];
const CHEST_ROW = '      - { id: chest, kind: chest, text_key: ui.npc.option.chest }\n';
/** The keeper `name` as anybody else: without the flag, without the rows. */
const noFlag = (name: string): Edit => [`npcs/${name}.yaml`, '\nchest: true\n', '\n'];
const noRow = (name: string): Edit => [`dialogues/${name}.yaml`, CHEST_ROW, ''];

describe('keepers of the chests (M6.5)', () => {
  it('keeps the limits of content and wire equal', async () => {
    expect(CHEST_CONTENT_LIMITS.maxSlots).toBe(CHEST_LIMITS.maxSlots);
    const { chest } = (await bundleOf([])).balance;
    expect(chest).toMatchObject({ own_slots: 48, shared_slots: 48, shared_put_min_level: 5 });
    expect(CHEST_CONTENT_LIMITS.maxLines).toBe(CHEST_LIMITS.maxLines);
  });

  it('are the ten of the design and Čeněk of Brodec, in the guide only while the chests are on', async () => {
    const marked = async (enabled: boolean) => {
      const bundle = await bundleOf([]);
      expect(
        Object.values(bundle.npcs)
          .filter((npc) => npc.chest)
          .map(({ id }) => id.slice(4))
          .sort(),
      ).toEqual([...KEEPERS].sort());
      const chest = { ...bundle.balance.chest!, enabled };
      return npcGuideOf({ ...bundle, balance: { ...bundle.balance, chest } })
        .zones['zone.greenhollow']!.filter((entry) => entry.chest)
        .map(({ id }) => id.slice(4));
    };
    expect(await marked(false)).toEqual([]);
    expect((await marked(true)).sort()).toEqual([...KEEPERS].sort());
  });

  it('stand in every settlement', async () => {
    expect(await issuesOf([noFlag('trader_zora'), noRow('trader_zora')])).toEqual([
      expect.stringMatching(
        /^zones\/greenhollow\.yaml areas\.\d+\.id: town "\w+" has nobody who keeps the chests$/,
      ),
    ]);
  });

  it('ties the flag to the option and the option to its place in every node', async () => {
    const name = 'innkeeper_hedvika';
    const file = `dialogues/${name}.yaml`;
    expect(await issuesOf([noFlag(name)])).toContain(
      `npcs/${name}.yaml dialogue: dialogue.${name} has a chest option, but the NPC keeps no chests`,
    );
    expect(await issuesOf([noRow(name)])).toContain(
      `npcs/${name}.yaml chest: no option of dialogue.${name} opens the chests`,
    );
    const bye = '      - { id: bye, kind: end, text_key: ui.npc.option.bye }\n';
    expect(await issuesOf([noRow(name), [file, bye, `${bye}${CHEST_ROW}`]])).toContain(
      `${file} nodes.first.options.3: the chest option must follow the shop`,
    );
    const again = `  again: { text_key: npc_text.${name}.again, options: *hub }`;
    const short = again.replace('*hub', `[${/\{.*\}/.exec(bye)![0]}]`);
    expect(await issuesOf([[file, again, short]])).toEqual([
      `${file} nodes.again.options: the chest option is missing in this node`,
    ]);
  });

  it('refuses a budget the largest move does not fit into', async () => {
    expect(await issuesOf([['balance.yaml', 'ledger_burst: 240', 'ledger_burst: 177']])).toEqual([
      'balance.yaml chest.ledger_burst: the largest move writes 178 ledger rows and would never fit',
    ]);
  });

  it('refuses more places than a slot key can name', async () => {
    expect(await issuesOf([['balance.yaml', 'own_slots: 48', 'own_slots: 101']])).toContainEqual(
      expect.stringMatching(/^balance\.yaml chest\.own_slots: Too big/),
    );
  });
});

// --- spoken greetings -----------------------------------------------------------------------------

describe('spoken greetings (M6.5)', () => {
  const file = 'voices.yaml';
  /** One line under test: in the place of the recorded one, or beside them all. */
  const say = async (key: string, words: string) => {
    const line = `  ${key}: '${words}'\n`;
    const written = (await readFile(join(REAL_CONTENT, file), 'utf8')).split('\n');
    const recorded = written.find((row) => row.startsWith(`  ${key}: `));
    return issuesOf([
      recorded === undefined
        ? [file, '\nlines:\n', `\nlines:\n${line}`]
        : [file, `${recorded}\n`, line],
    ]);
  };

  it('are one unbroken piece of the text on the screen', async () => {
    const bundle = await bundleOf([]);
    expect(bundle.voices).toMatchObject({ rules: { repeat_s: 60, keep_clips: 24 } });
    expect(Object.keys(bundle.voices!.lines)).toHaveLength(
      // said in passing; R2.2: two people of chapter 7 and the shouts of the Popeláři; R2.4: what the guardian says; 29 December 2026: 13 greetings,
      // 47 lines in passing and 23 shouts, 24 lines for a moment (one of them the greeting of Kašpar after his story), 17 words of a fight
      146 + 6 + 10 + 5 + 7 + 56 + 13 + 47 + 23 + 24 + 17,
    );
    const key = 'npc_text.smith_radim.again';
    expect(bundle.i18n.cs[key]).toBe('Kovadlina je teplá. Co to bude?');
    expect(await say(key, 'Kovadlina je teplá. Co to bude?')).toEqual([]);
    // A piece may end inside a sentence, with a mark of its own.
    expect(await say(key, 'Kovadlina je teplá. Co to.')).toEqual([]);
    expect(await say(key, 'Kovadlina je teplá, co to bude?')).toEqual([
      `${file} lines.${key}: the recorded words are no longer one piece of the text: record again or remove the line`,
    ]);
    // The text was changed after the recording.
    expect(
      await issuesOf([['i18n/cs.yaml', 'Kovadlina je teplá.', 'Kovadlina je studená.']]),
    ).toHaveLength(1);
  });

  it('are greetings and nothing else', async () => {
    const only = (key: string) =>
      `${file} lines.${key}: only the greeting of a dialogue is spoken (npc_text.<name>.first|again|after|road|quest|ember|home)`;
    for (const key of ['npc_text.smith_radim.a_edge', 'npc_text.nobody.first', 'ui.npc.close'])
      expect(await say(key, 'Vítej.')).toEqual([only(key)]);
  });

  it('what people say in passing belongs to a person, is written down whole and has its rules', async () => {
    const key = 'npc_text.smith_radim.pass1';
    expect(await say(key, 'Kladivo zpívá.')).toEqual([
      `${file} lines.${key}: the recorded words are no longer one piece of the text: record again or remove the line`,
    ]);
    expect(await say('npc_text.nobody.pass1', 'Vítej.')).toEqual([
      `${file} lines.npc_text.nobody.pass1: there is no npc.nobody to say it`,
    ]);
    const bundle = await bundleOf([]);
    const { passing, people } = voiceCatalogOf(bundle)!;
    expect(passing!.rules).toEqual(bundle.voices!.passing);
    expect(passing!.people['npc.smith_radim']).toEqual({
      [key]: 'voices/smith_radim_pass1.m4a',
      'npc_text.smith_radim.rain': 'voices/smith_radim_rain.m4a',
    });
    // Most have a second one, said when the first was heard not long ago.
    expect(Object.keys(passing!.people['npc.trader_nela']!)).toEqual([
      'npc_text.trader_nela.pass1',
      'npc_text.trader_nela.pass2',
    ]);
    // No greeting: nobody says it in a talk, and it is not loaded for one.
    expect(people['npc.smith_radim']).not.toHaveProperty([key]);
    // These two have no such words yet, nor has whoever has no voice at all.
    const silent = Object.keys(bundle.npcs).filter((id) => !(id in passing!.people));
    const mute = peopleWithoutVoice(bundle.npcs).map((name) => `npc.${name}`);
    const wordless = ['keykeeper_kunhuta', 'night_watch_lampert'];
    expect(silent.sort()).toEqual([...mute, ...wordless.map((name) => `npc.${name}`)].sort());
    // Every one is read in a bubble: three short lines at most.
    for (const lines of Object.values(passing!.people))
      for (const textKey of Object.keys(lines)) {
        expect(bundle.i18n.cs[textKey], textKey).toBe(bundle.voices!.lines[textKey]);
        expect(bundle.i18n.cs[textKey]!.length, textKey).toBeLessThanOrEqual(60);
      }
    // Lines without their rules are nobody's.
    const { passing: _rules, ...without } = bundle.voices!;
    expect(voiceCatalogOf({ ...bundle, voices: without })).not.toHaveProperty('passing');
  });

  it('a line for a moment has a moment that comes', async () => {
    const at = (key: string) => `${file} passing.when.npc_text.${key}`;
    const changed = async (from: string, to: string) => issuesOf([[file, from, to]]);
    expect(await changed('aftermath: smother', 'aftermath: murk')).toEqual([
      `${at('warden_drahomira.event_lost')}: event.foreign_fire never ends like this`,
    ]);
    expect(
      await changed('id: event.ashen_raid, outcome: success', 'id: event.x, outcome: success'),
    ).toEqual([`${at('reeve_matej.event_won')}: event.x never ends like this`]);
    expect(await changed('quest_done: quest.what_they_burn', 'quest_done: quest.none')).toEqual([
      `${at('runaway_blanka.evening')}: unknown quest "quest.none"`,
    ]);
    expect(await changed('  evening: { from: 18, to: 5 }\n', '')).toHaveLength(11);
    const key = 'npc_text.smith_radim.event_won';
    expect(await say(key, 'Vítej.')).toContain(
      `${file} lines.${key}: after which event: passing.when is missing`,
    );
    expect(
      await changed(
        'npc_text.sleepless_kaspar.pass1: { quest_open: quest.second_word }',
        'npc_text.nobody.pass1: { quest_open: quest.second_word }',
      ),
    ).toEqual([`${at('nobody.pass1')}: no such line said in passing`]);
  });

  it('whoever stands in two places says at each only what fits there, and nothing twice', async () => {
    const bundle = await bundleOf([]);
    const { voices, zones, dialogues } = bundle;
    const rows = zones['zone.greenhollow']!.npcs.filter(
      ({ npc }) => npc === 'npc.sleepless_kaspar',
    );
    const when = voices!.passing!.when!;
    expect(rows).toHaveLength(2);
    expect(when['npc_text.sleepless_kaspar.pass1']).toEqual(rows[0]!.when);
    // Beside his brother he is heard when he greets; walking up to him must not give the same sentences away before.
    const { start, nodes } = dialogues['dialogue.sleepless_kaspar']!;
    const home = 'npc_text.sleepless_kaspar.home';
    expect(rows[1]!.when).toEqual(start[0]!.when);
    expect(nodes[start[0]!.node]!.text_key).toBe(home);
    const { people, passing } = voiceCatalogOf(bundle)!;
    expect(people['npc.sleepless_kaspar']).toHaveProperty(
      [home],
      'voices/sleepless_kaspar_home.m4a',
    );
    expect(Object.keys(passing!.people['npc.sleepless_kaspar']!)).toEqual([
      'npc_text.sleepless_kaspar.pass1',
    ]);
  });

  it('of people who walk are also spoken on the road, by the same rules', async () => {
    const key = 'npc_text.carter_kveta.road';
    expect(await say(key, 'Zastavit umí hned.')).toEqual([]);
    expect(await say(key, 'Zastavit umí pozdě.')).toHaveLength(1);
    // Hers alone: whoever stands has no such greeting.
    expect(await say('npc_text.smith_radim.road', 'Vítej.')).toHaveLength(1);
    const bundle = await bundleOf([]);
    const { people } = voiceCatalogOf(bundle)!;
    expect(people['npc.carter_kveta']).toHaveProperty([key], 'voices/carter_kveta_road.m4a');
    const onTheRoad = Object.keys(people).filter((id) =>
      Object.keys(people[id]!).some((line) => line.endsWith('.road')),
    );
    // Whoever waits for a voice waits for this line, too.
    const silent = PEOPLE_WITHOUT_VOICE.map((name) => `npc.${name}`);
    expect(onTheRoad.sort()).toEqual(
      Object.keys(bundle.walks!)
        .filter((id) => !silent.includes(id))
        .sort(),
    );
  });

  it('are recorded for everybody; whoever comes without them is named in one summary, no fault', async () => {
    const { npcs, dialogues, voices } = await bundleOf([]);
    const without = peopleWithoutVoice(npcs);
    // D2: Toník never has a voice (decided), and has three. Everybody else has one (people-without-art.ts).
    const greetings = 3;
    // Alois says his `home` (after the sea story) without a voice: nobody recorded it.
    const waiting = { people: ['fishmonger_alois', ...without].sort(), greetings: greetings + 1 };
    expect(unrecordedGreetings({ npcs, dialogues, voices })).toEqual(waiting);
    // Without the lines of two people. Bára's `beginner` is never spoken, so nobody misses it.
    const lines = Object.fromEntries(
      Object.entries(voices!.lines).filter(([key]) => !/\.(?:carter_kveta|guard_bara)\./.test(key)),
    );
    expect(unrecordedGreetings({ npcs, dialogues, voices: { ...voices!, lines } })).toEqual({
      people: ['carter_kveta', 'guard_bara', ...waiting.people].sort(),
      greetings: 4 + 3 + waiting.greetings,
    });
    expect(unrecordedGreetings({ npcs, dialogues })).toEqual({ people: [], greetings: 0 });
  });

  it('reach the client by person: everybody has at least two greetings, each a beginning of the own dialogue', async () => {
    const bundle = await bundleOf([]);
    expect(silentVoiceLines(bundle)).toEqual([]);
    const { rules, people } = voiceCatalogOf(bundle)!;
    expect(rules).toEqual(bundle.voices!.rules);
    const silent = peopleWithoutVoice(bundle.npcs).map((name) => `npc.${name}`);
    expect(Object.keys(bundle.npcs)).toEqual(expect.arrayContaining(silent));
    expect(Object.keys(people).sort()).toEqual(
      Object.keys(bundle.npcs)
        .filter((id) => !silent.includes(id))
        .sort(),
    );
    for (const [npcId, clips] of Object.entries(people)) {
      const { start, nodes } = bundle.dialogues[bundle.npcs[npcId]!.dialogue]!;
      const greetings = start.map(({ node }) => nodes[node]!.text_key);
      expect(greetings, npcId).toEqual(expect.arrayContaining(Object.keys(clips)));
      expect(Object.keys(clips).length, npcId).toBeGreaterThanOrEqual(2);
    }
    expect(people['npc.smith_radim']).toEqual({
      'npc_text.smith_radim.first': 'voices/smith_radim_first.m4a',
      'npc_text.smith_radim.again': 'voices/smith_radim_again.m4a',
    });
  });

  it('are silent without a clip, and nobody speaks without any', async () => {
    const { voices, assets } = await bundleOf([]);
    const files = { ...assets.files };
    delete files['asset.voice_smith_radim_again'];
    const less = { voices, assets: { ...assets, files } };
    expect(silentVoiceLines(less)).toEqual(['npc_text.smith_radim.again']);
    expect(Object.keys(voiceCatalogOf(less)!.people['npc.smith_radim']!)).toEqual([
      'npc_text.smith_radim.first',
    ]);
    const { calls, ...greetings } = voices!;
    expect(voiceCatalogOf({ voices: greetings, assets: { files: {} } })).toBeNull();
    // R2.2: shouts are read without a clip too.
    expect(voiceCatalogOf({ voices, assets: { files: {} } })).toMatchObject({
      people: {},
      calls: { rules: calls, clips: {} },
    });
    expect(voiceCatalogOf({ assets })).toBeNull();
  });

  it('have no clip without a line', async () => {
    const assets = await readFile(join(REAL_CONTENT, 'assets.yaml'), 'utf8');
    const [, id] = /\n {2}(asset\.\w+):\n/.exec(assets.slice(assets.indexOf('\nfiles:')))!;
    const issues = await issuesOf([
      ['assets.yaml', `\n  ${id}:\n`, '\n  asset.voice_smith_radim_after:\n'],
    ]);
    expect(issues).toContainEqual(
      expect.stringMatching(/asset\.voice_smith_radim_after has no line in voices\.yaml$/),
    );
  });
});
