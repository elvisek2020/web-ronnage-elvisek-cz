/**
 * H1 (docs/milestones/H1.md §5, docs/world/greenhollow-world.md §18): the words, people and quests of the castle Strážov. What the design wrote down
 * literally stays so, every spoon says what lies at its very place, and nothing speaks of what is not built yet.
 */
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  hintToward,
  questCatalogOf,
  type ContentBundle,
  type DialogueNode,
  type Quest,
} from '@ronnage/content-schema';
import {
  CASTLE_GARDEN,
  CASTLE_LAND,
  CASTLE_ROAD,
  CASTLE_ROOMS,
  CASTLE_TOWER,
  CASTLE_WARD,
  CASTLE_WARD_SOLIDS,
  castlePlaceAt,
  inCastleRect,
  isTrivial,
  npcMark,
  startNodeOf,
  visibleOptions,
  walkPoseAt,
  type CastleRect,
  type DialogueFacts,
  type QuestWho,
} from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { checkContent, formatIssues } from './index';
import { textsOfQuest } from './quest-texts';

const CONTENT = resolve(import.meta.dirname, '../../../content');
const ZONE = 'zone.greenhollow';
const [LIGHT, SPOONS, ROUND, ASLEEP] = [
  'quest.light_in_the_castle',
  'quest.eight_spoons',
  'quest.the_round',
  'quest.fell_asleep',
] as const;
const CHAIN: readonly string[] = [LIGHT, SPOONS, ROUND, ASLEEP];
const BANNER = 'quest.broken_gate';
const KUNHUTA = 'npc.keykeeper_kunhuta';
const LAMPERT = 'npc.night_watch_lampert';

let bundle: ContentBundle;
/** Texts of cs.castle.yaml by key. */
let own: Map<string, string>;
beforeAll(async () => {
  const result = await checkContent(CONTENT);
  if (!result.ok) throw new Error(formatIssues(result.issues));
  bundle = result.bundle;
  own = new Map();
  const flatten = (value: unknown, path: string[]): void => {
    if (typeof value === 'string') own.set(path.join('.'), value);
    else if (value && typeof value === 'object')
      for (const [key, below] of Object.entries(value)) flatten(below, [...path, key]);
  };
  flatten(parse(await readFile(resolve(CONTENT, 'i18n/cs.castle.yaml'), 'utf8')), []);
});

const say = (key: string): string => {
  const text = bundle.i18n.cs[key];
  if (text === undefined) throw new Error(`no text ${key}`);
  return text;
};
const questOf = (id: string): Quest => bundle.quests!.quests.find((quest) => quest.id === id)!;
const pointsOf = (id: string) => bundle.quests!.objects.find((object) => object.id === id)!.points;
const facts = (done: readonly string[], more: Partial<DialogueFacts> = {}): DialogueFacts => ({
  ...{ level: 17, classId: 'class.warden', firstVisit: false, questsDone: new Set(done) },
  ...more,
});
/** Everything a person may say: the greeting, every row one sees and what follows. */
function heardFrom(dialogueId: string, who: DialogueFacts): string[] {
  const { nodes } = bundle.dialogues[dialogueId]!;
  const open = [startNodeOf(bundle.dialogues[dialogueId]!, who)!];
  const seen = new Set(open);
  const words: string[] = [];
  for (const id of open) {
    const node: DialogueNode = nodes[id]!;
    words.push(say(node.text_key));
    for (const option of visibleOptions(node, who)) {
      words.push(say(option.text_key));
      if (option.kind !== 'goto' || seen.has(option.node)) continue;
      seen.add(option.node);
      open.push(option.node);
    }
  }
  return words;
}

describe('the quests of the castle', () => {
  it('follow one another; the last one also needs the banner, and no level opens it', () => {
    const chain = CHAIN.map(questOf);
    expect(chain.map(({ min_level }) => min_level)).toEqual([14, 15, 16, 17]);
    expect(chain.map(({ requires }) => requires?.quests ?? [])).toEqual([
      [],
      [LIGHT],
      [SPOONS],
      [ROUND, BANNER],
    ]);
    expect(chain.some(({ requires }) => requires?.or_level !== undefined)).toBe(false);
    expect(chain.every(({ category }) => category === 'side')).toBe(true);
  });

  it('wait for nobody: no creature, no goods, no event', () => {
    const kinds = CHAIN.flatMap((id) =>
      questOf(id).stages.flatMap(({ objectives }) => objectives.map(({ kind }) => kind)),
    );
    expect(kinds).toEqual(['visit', 'use', 'use', 'use', 'talk', 'talk', 'use']);
  });

  it('all four keep their mark for a mage of 23, and no other quest of the game beckons', () => {
    const { quests } = bundle.quests!;
    expect(quests.filter(({ beckons }) => beckons).map(({ id }) => id)).toEqual(CHAIN);
    const who: QuestWho = {
      ...{ level: 23, classId: 'class.rune_mage', active: new Map(), day: '', acceptedToday: 0 },
      doneToday: new Set(),
      done: new Set(quests.map(({ id }) => id).filter((id) => !CHAIN.includes(id))),
    };
    expect(isTrivial(questOf(LIGHT), who, bundle.quests!.rules)).toBe(false);
    const givers = ['npc.captain_rostislav', KUNHUTA, LAMPERT, KUNHUTA];
    givers.forEach((giver, done) => {
      const now = { ...who, done: new Set([...who.done, ...CHAIN.slice(0, done)]) };
      expect(
        npcMark(giver, bundle.quests!, now, () => 0),
        CHAIN[done],
      ).toEqual({
        ...{ kind: 'side', trivial: false },
      });
    });
  });
});

describe('the words of the castle', () => {
  it('keep what the design wrote down', () => {
    const binding: Record<string, string> = {
      [`${LIGHT}.offer`]:
        'Vidíš ten hrad nad Pobořenou branou? Třicet let ho hlásíme jako prázdný. Kouř z komína hlásíme zvlášť.',
      'npc_text.keykeeper_kunhuta.first': 'Tedy, skoro. Sedí tu se mnou Nikdo.',
      'npc_text.keykeeper_kunhuta.a_nobody': 'Nikdo, řekli jsme. A on si to zapamatoval.',
      'npc_text.keykeeper_kunhuta.a_armours': 'Zdálky to vypadalo jako posádka. Teď už i zblízka.',
      'npc_text.keykeeper_kunhuta.a_watch':
        'Devětkrát poslal zpátky prázdný hrnec a ani slovo. Aspoň mu chutnalo.',
      'npc_text.night_watch_lampert.a_orders': 'Protože Nikdo smí projít i v noci.',
      [`${SPOONS}.complete`]:
        'Osm a jedna je devět. Tak vidíš, teď už chybí jen ti, kdo s nimi budou jíst.',
      [`${ROUND}.offer`]: 'Odpoví mi jen ozvěna, a ta to přehání.',
      [`${ASLEEP}.say.b`]: 'Od té doby radši chodím. Vsedě usínám.',
      [`${ASLEEP}.say.c`]:
        'Usnuli? Já se kvůli nim budím a oni zaspali! Vezmi ten prapor a pověs jim ho domů. Nic lepšího mi o té bráně ještě nikdo neřekl.',
      'quest_seen.service_book.1':
        '„Devátý hrnec se vrátil prázdný. Světlo na Hlásce zhaslo. Jdeme tam. První hlídka padla u dolní brány.“ A pod tím jinou rukou: „Únavou.“',
      'npc_text.hermit_ignac.a_relief':
        'Na střídání? Ten by žádné neposlechl. Vyřiď jim, ať jdou spát.',
      // Hers since M6.1, word for word: the castle only finishes the sentence.
      [`${BANNER}.offer`]:
        'První hlídka padla u Pobořené brány. Prapor tam leží dodnes a mě to budí.',
    };
    for (const [key, words] of Object.entries(binding)) expect(say(key), key).toContain(words);
  });

  it('all belong to something, promise nothing that is not there and let nobody come to harm', () => {
    const used = new Set<string>([
      ...Object.values(bundle.dialogues).flatMap(({ nodes }) =>
        Object.values(nodes).flatMap(({ options, text_key }) => [
          text_key,
          ...options.map((option) => option.text_key),
        ]),
      ),
      ...CHAIN.flatMap((id) => textsOfQuest(questOf(id)).map(({ key }) => key)),
      ...[KUNHUTA, LAMPERT].flatMap((id) => [`${id}.name`, `${id}.role`]),
      ...bundle.zones[ZONE]!.areas.map(({ name_key }) => name_key),
      ...bundle.zones[ZONE]!.npcs.flatMap(({ route }) =>
        route ? [route.name_key, ...route.stops.map(({ name_key }) => name_key)] : [],
      ),
    ]);
    const content = [...own.keys()].filter((key) => /^(?:npc|quest|area|route)/.test(key));
    expect(content.length).toBeGreaterThan(60);
    // `quest_seen` has a test of its own below.
    expect(content.filter((key) => !used.has(key) && !key.startsWith('quest_seen.'))).toEqual([]);
    const texts = [...own].map(([key, text]) => `${key}: ${text}`);
    expect(texts.filter((text) => /sklep|klape|\bdole\b|Bohdan|prak/i.test(text))).toEqual([]);
    expect(texts.filter((text) => /umř|zemř|mrtv|zahyn|pohřb|zabi[jlt]/i.test(text))).toEqual([]);
    // The watchers are „hlídači“, „strážce“ is the class of the player; the name of the last keeper is for chapter 7.
    expect(texts.filter((text) => /strážc|strážní|Eliáš/i.test(text))).toEqual([]);
  });

  it('the way there is the one Rostislav tells: off the road at Pobořená brána to the east', () => {
    const gate = bundle.zones[ZONE]!.areas.find(({ id }) => id === 'broken_gate')!.rect;
    const [start] = CASTLE_ROAD;
    expect(start!.x >= gate.x && start!.x <= gate.x + gate.width).toBe(true);
    expect(start!.z >= gate.z && start!.z <= gate.z + gate.depth).toBe(true);
    CASTLE_ROAD.slice(1).forEach(({ x }, i) => expect(x).toBeGreaterThan(CASTLE_ROAD[i]!.x));
    expect(say(`${LIGHT}.progress`)).toContain('U Pobořené brány odboč na východ');
  });

  it('nobody says how the first watch fell before the player has read it, not even the name of the quest', () => {
    const answer = /zaspal|usnul|usínám|únav|vyspal|spím jako/i;
    for (const part of ['name', 'summary', 'offer', 'progress', 'obj.a'])
      expect(say(`${ASLEEP}.${part}`), part).not.toMatch(answer);
    for (let n = 0; n < CHAIN.length; n++)
      for (const id of Object.keys(bundle.dialogues)) {
        const who = facts([BANNER, ...CHAIN.slice(0, n)]);
        if (id === 'dialogue.hermit_ignac' || id === 'dialogue.warden_drahomira')
          expect(heardFrom(id, who).join(' '), id).not.toMatch(/prapor|střídání/);
        else if (/kunhuta|lampert|rostislav|pribik/.test(id))
          expect(heardFrom(id, who).filter((text) => answer.test(text))).toEqual([]);
      }
  });

  it('somebody always says where it goes on: to Rostislav, to Lampert, to Drahomíra', () => {
    const { min_level: from } = questOf(LIGHT);
    const start = (done: readonly string[], more: Partial<DialogueFacts> = {}) => {
      const dialogue = bundle.dialogues['dialogue.keykeeper_kunhuta']!;
      return say(dialogue.nodes[startNodeOf(dialogue, facts(done, more))!]!.text_key);
    };
    // Straight into the castle, without having asked at Sedlo.
    for (const firstVisit of [true, false]) {
      expect(start([], { firstVisit, level: from })).toMatch(/hejtman/i);
      expect(start([], { firstVisit, level: from - 1 })).not.toMatch(/hejtman/i);
    }
    expect(start([], { firstVisit: true, questsActive: new Set([LIGHT]) })).not.toMatch(/hejtman/i);
    expect(say(`${SPOONS}.complete`)).toContain('Lampertem na hradbách');
    expect(start([LIGHT, SPOONS])).toMatch(/Lamperta/);
    // Without the banner her last quest never opens; with it nothing is missing.
    expect(start([LIGHT, SPOONS, ROUND])).toMatch(/Prapor.*Drahomíra|prapor.*Drahomíra/);
    expect(start([LIGHT, SPOONS, ROUND, BANNER])).not.toMatch(/Drahomíra/);
    expect(questOf(BANNER).giver).toBe('npc.warden_drahomira');
  });

  it('greet by what has been done, also on the first talk after a restart', () => {
    const node = (person: string, done: readonly string[], more: Partial<DialogueFacts> = {}) =>
      startNodeOf(bundle.dialogues[`dialogue.${person}`]!, facts(done, more));
    const first = { firstVisit: true };
    expect(node('keykeeper_kunhuta', [LIGHT])).toBe('again');
    expect(node('keykeeper_kunhuta', [], { ...first, level: 4 })).toBe('first');
    expect(node('keykeeper_kunhuta', [LIGHT, SPOONS], first)).toBe('lampert');
    expect(node('keykeeper_kunhuta', [LIGHT, SPOONS, ROUND, BANNER], first)).toBe('laid');
    expect(node('keykeeper_kunhuta', CHAIN, first)).toBe('after');
    expect(node('night_watch_lampert', CHAIN, { ...first, atStop: 'road' })).toBe('after');
    expect(node('night_watch_lampert', [], first)).toBe('first');
    expect(node('night_watch_lampert', CHAIN.slice(0, 3), first)).toBe('again');
  });

  it('Sedlo, the camp and Ignác know of it once the player has been there', () => {
    const rows = (person: string, who: DialogueFacts) => heardFrom(`dialogue.${person}`, who);
    const told: [person: string, quest: string, key: string][] = [
      ['captain_rostislav', LIGHT, 'npc_text.captain_rostislav.a_castle'],
      ['captain_rostislav', SPOONS, 'npc_text.captain_rostislav.a_spyglass'],
      ['warden_drahomira', ASLEEP, 'npc_text.warden_drahomira.a_banner'],
    ];
    for (const [person, quest, key] of told)
      for (const story of [[], ['quest.ninth_voice']]) {
        expect(rows(person, facts(story)), key).not.toContain(say(key));
        expect(rows(person, facts([...story, quest])), key).toContain(say(key));
      }
    const knock = say('npc_text.soldier_pribik.a_castle');
    expect(rows('soldier_pribik', facts([]))).not.toContain(knock);
    expect(rows('soldier_pribik', facts([], { questsActive: new Set([LIGHT]) }))).toContain(knock);
    // He speaks of the keeper only after chapter 7.
    const relief = say('npc_text.hermit_ignac.a_relief');
    expect(rows('hermit_ignac', facts(['quest.what_they_burn', ASLEEP]))).not.toContain(relief);
    const over = ['quest.what_they_burn', 'quest.last_ember', ASLEEP];
    expect(rows('hermit_ignac', facts(over))).toContain(relief);
  });
});

describe('what lies where', () => {
  const near = (rect: CastleRect, at: { x: number; z: number }) =>
    Math.hypot(
      Math.max(rect.x0 - at.x, 0, at.x - rect.x1),
      Math.max(rect.z0 - at.z, 0, at.z - rect.z1),
    );
  const room = (id: string) => CASTLE_ROOMS.find((one) => one.id === id)!;
  const ward = (id: string) => CASTLE_WARD_SOLIDS.find((one) => one.id === id)!;

  it('every spoon has words for its very place, in the order of the points', () => {
    const spoons = pointsOf('castle_spoon');
    const lines = spoons.map((_, i) => say(`quest_seen.castle_spoon.at_${i + 1}`));
    expect(
      [...own.keys()].filter((key) => key.startsWith('quest_seen.castle_spoon.')),
    ).toHaveLength(spoons.length);
    const top = CASTLE_TOWER.floors.at(-1)!;
    const bastion = (x: number, z: number) => ({
      x0: x - 3.4,
      z0: z - 3.4,
      x1: x + 3.4,
      z1: z + 3.4,
    });
    const places: [words: RegExp, rect: CastleRect, within: number][] = [
      [/postelí.*11 402/, room('bunk_room'), 0],
      [/v seně/, ward('stables'), 3],
      [/pramene/, ward('spring'), 3],
      [/zapustila kořeny/, CASTLE_GARDEN, 0],
      [/Hláska/, bastion(920, 557), 0],
      [/kuchařce/, room('library'), 0],
      [/slyšet vodopád/, bastion(988, 501), 0],
      [
        /Hnízdo.*vyrytým R/,
        { x0: top.x, z0: top.z, x1: top.x + top.width, z1: top.z + top.depth },
        0,
      ],
    ];
    places.forEach(([words, rect, within], i) => {
      expect(lines[i], `spoon ${i + 1}`).toMatch(words);
      expect(near(rect, spoons[i]!), `spoon ${i + 1}`).toBeLessThanOrEqual(within);
    });
    // „Dvě lžíce leží na baštách, jedna v knihovně a jedna úplně nahoře na věži.“ Four are named before.
    expect(say(`${SPOONS}.progress`)).toMatch(
      /Stáje, pramen a zahrada.*předhradí.*noclehárna.*Dvě.*jedna.*jedna/,
    );
  });

  it('one is led round the spoons in their written order, never to the nearest one behind a wall', () => {
    const spoons = pointsOf('castle_spoon');
    const hints = questCatalogOf(bundle)!.hints[SPOONS]!.a!;
    const kitchen = { x: 976, z: 514 };
    expect(hintToward(hints, kitchen)).toMatchObject(spoons[0]!);
    // One found along the way is left out, the order stays.
    expect(hintToward(hints.slice(3), kitchen)).toMatchObject(spoons[3]!);
    expect(bundle.quests!.objects.filter(({ in_order }) => in_order).map(({ id }) => id)).toEqual([
      'castle_spoon',
    ]);
  });

  it('the fires stand on the four bastions and are told in the order they are lit', () => {
    const fires = pointsOf('bastion_fire');
    expect(
      new Set(fires.map(({ x, z }) => `${x < 954 ? 'w' : 'e'}${z < 529 ? 'n' : 's'}`)).size,
    ).toBe(4);
    for (const { x, z } of fires)
      expect(
        Math.max(Math.abs(Math.abs(x - 954) - 34), Math.abs(Math.abs(z - 529) - 28)),
      ).toBeLessThan(3.4);
    expect([1, 2, 3, 4].map((n) => say(`quest_seen.bastion_fire.${n}`).split(' ')[0])).toEqual([
      'První',
      'Druhý',
      'Třetí',
      'Čtvrtý',
    ]);
  });

  it('the book lies in the library and the banner under the hearth of the hall', () => {
    expect(
      inCastleRect(room('library'), pointsOf('service_book')[0]!.x, pointsOf('service_book')[0]!.z),
    ).toBe(true);
    expect(
      inCastleRect(room('hall'), pointsOf('banner_hook')[0]!.x, pointsOf('banner_hook')[0]!.z),
    ).toBe(true);
  });
});

describe('Lampert', () => {
  it('goes round on the walls and never leaves the castle or enters a room', () => {
    const plan = bundle.walks![LAMPERT]!;
    const passed = new Set<string>();
    for (let ms = 0; ms < plan.cycle_ms; ms += 250) {
      const { x, z } = walkPoseAt(plan, ms);
      const place = castlePlaceAt(x, z);
      expect(place === 'floor' || place === 'court', `${x}, ${z}`).toBe(true);
      expect(
        CASTLE_ROOMS.some((one) => inCastleRect(one, x, z)),
        `${x}, ${z}`,
      ).toBe(false);
      expect(inCastleRect(CASTLE_WARD, x, z)).toBe(false);
      expect(inCastleRect(CASTLE_LAND, x, z)).toBe(true);
      for (const [name, bx, bz] of [
        ['nw', 920, 501],
        ['ne', 988, 501],
        ['sw', 920, 557],
        ['se', 988, 557],
      ] as const)
        if (Math.hypot(x - bx, z - bz) < 3) passed.add(name);
    }
    expect([...passed].sort()).toEqual(['ne', 'nw', 'se', 'sw']);
  });

  it('goes four rounds by night and two by day', () => {
    const rounds = bundle.zones[ZONE]!.npcs.find(({ npc }) => npc === LAMPERT)!.route!.trips.filter(
      ({ to }) => to === 'north_bastion',
    );
    expect(rounds.map(({ departs }) => departs)).toEqual([0, 3, 6, 11, 16, 20.5]);
  });
});
