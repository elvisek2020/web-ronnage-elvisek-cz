/**
 * T2.3 (docs/milestones/T2.md §7.3): the words of chapter 9 and of what stands around it. Who has not played it hears nowhere why the sea goes
 * away; once it stands nobody says that it leaves; pearls and lamps are told with the numbers they have.
 */
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  chainOf,
  npcGuideOf,
  type ContentBundle,
  type DialogueNode,
} from '@ronnage/content-schema';
import { startNodeOf, visibleOptions, type ChainFacts, type DialogueFacts } from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { checkContent, formatIssues } from './index';
import { textsOfContract, textsOfQuest } from './quest-texts';

const REAL_CONTENT = resolve(import.meta.dirname, '../../../content');
const ZONE = 'zone.greenhollow';
const CHAPTER = [
  'quest.light_that_walks',
  'quest.where_it_crosses',
  'quest.the_order',
  'quest.one_word',
  'quest.who_does_not_sleep',
  'quest.second_word',
  'quest.last_row',
];
const EARLIER = ['quest.black_watch', 'quest.salt_over_gold', 'quest.ninth_voice'];
const NUMBERS = ['nula', 'jedna', 'dvě', 'tři'];
const ORDINALS = ['První', 'Druhá', 'Třetí', 'Čtvrtá', 'Pátá', 'Šestá', 'Sedmá', 'Osmá'];

let bundle: ContentBundle;
let say: (key: string) => string;
beforeAll(async () => {
  const result = await checkContent(REAL_CONTENT);
  if (!result.ok) throw new Error(formatIssues(result.issues));
  bundle = result.bundle;
  say = (key) => {
    const text = bundle.i18n.cs[key];
    if (text === undefined) throw new Error(`no text ${key}`);
    return text;
  };
});

const facts = (
  done: readonly string[],
  more: Partial<DialogueFacts> & { chain?: ChainFacts } = {},
): DialogueFacts => {
  const { chain, ...rest } = more;
  return {
    ...{ level: 23, classId: 'class.warden', firstVisit: false, questsDone: new Set(done) },
    ...(chain && { events: new Map([['event.high_water', chain]]) }),
    ...rest,
  };
};
const nodeOf = (person: string, ...rest: Parameters<typeof facts>) =>
  startNodeOf(bundle.dialogues[`dialogue.${person}`]!, facts(...rest));

/** Everything a person may say to somebody: the greeting, every row he sees and what follows. */
function heardFrom(dialogueId: string, who: DialogueFacts): string[] {
  const dialogue = bundle.dialogues[dialogueId]!;
  const open: string[] = [startNodeOf(dialogue, who)!];
  const seen = new Set<string>(open);
  const words: string[] = [];
  for (const id of open) {
    const node: DialogueNode = dialogue.nodes[id]!;
    words.push(say(node.text_key));
    for (const option of visibleOptions(node, who)) {
      words.push(say(option.text_key));
      if (option.kind === 'goto' && !seen.has(option.node)) {
        seen.add(option.node);
        open.push(option.node);
      }
    }
  }
  return words;
}

describe('texts of the shoals', () => {
  it('belong to something in the content, and nobody comes to harm in them', async () => {
    const { chapters, quests, boards } = bundle.quests!;
    const zone = bundle.zones[ZONE]!;
    const used = new Set<string>([
      ...Object.values(bundle.dialogues).flatMap(({ nodes }) =>
        Object.values(nodes).flatMap(({ options, text_key }) => [
          text_key,
          ...options.map((option) => option.text_key),
        ]),
      ),
      ...quests.flatMap((quest) => textsOfQuest(quest).map(({ key }) => key)),
      ...boards.flatMap(({ contracts }) =>
        contracts.flatMap((contract) => textsOfContract(contract).map(({ key }) => key)),
      ),
      ...chapters.map(({ id }) => `quest_chapter.${id}.name`),
      ...zone.areas.map(({ name_key }) => name_key),
    ]);
    const texts = new Map<string, string>();
    const flatten = (value: unknown, path: string[]): void => {
      if (typeof value === 'string') texts.set(path.join('.'), value);
      else if (value && typeof value === 'object')
        for (const [key, below] of Object.entries(value)) flatten(below, [...path, key]);
    };
    for (const file of ['tide', 'sea-story', 'shoals', 'high-water', 'encounters'])
      flatten(parse(await readFile(resolve(REAL_CONTENT, `i18n/cs.${file}.yaml`), 'utf8')), []);
    const spoken = [...texts.keys()].filter((key) =>
      /^(?:npc_text|quest|contract|quest_chapter|area)\./.test(key),
    );
    expect(spoken.length).toBeGreaterThan(200);
    expect(spoken.filter((key) => !used.has(key))).toEqual([]);
    const sad = /\b(?:umř|zemř|mrtv|utop|zahyn|pohřb|zabi[jlt])/i;
    expect([...texts].filter(([, text]) => sad.test(text))).toEqual([]);
  });
});

describe('before chapter 9 is over', () => {
  it('nobody gives the answer away', () => {
    // Who stands beside the stone, whose brother he is, what the sea hears and that it stands now.
    const answer = /Kašpar|bratr|stýskalo|moře stojí|kámen Zpátky|druhé slovo/i;

    const people = Object.keys(bundle.dialogues);
    for (let n = 0; n < CHAPTER.length; n++) {
      const who = facts([...EARLIER, ...CHAPTER.slice(0, n)]);
      const told = people
        .filter((id) => n < 5 || id !== 'dialogue.sleepless_kaspar')
        .flatMap((id) => heardFrom(id, who).filter((text) => answer.test(text)));
      expect(told, `after ${n} quests`).toEqual([]);
    }
  });

  it('the story waits for no tide, for nobody else and for no creature of the flood', () => {
    const { objects, quests } = bundle.quests!;
    const wet = new Set(objects.filter((own) => own.under_water).map(({ id }) => id));
    const zone = bundle.zones[ZONE]!;
    const always = new Set<string>(
      zone.spawns.filter(({ phase, rare }) => !phase && !rare).map(({ mob }) => mob),
    );
    for (const id of CHAPTER) {
      const quest = quests.find((own) => own.id === id)!;
      expect(quest.chapter, id).toBe('where_the_sea_goes');
      expect(quest.group, id).toBeFalsy();
      for (const objective of quest.stages.flatMap(({ objectives }) => objectives)) {
        expect(objective.kind, id).not.toBe('event');
        if (objective.kind === 'use') expect(wet.has(objective.object), id).toBe(false);
        if (objective.kind === 'kill')
          expect(objective.mobs.filter((mob) => !always.has(mob))).toEqual([]);
      }
    }
  });
});

describe('once the sea stands', () => {
  it('whoever lives by it says so, also on the first talk after a restart', () => {
    const done = [...EARLIER, ...CHAPTER];
    for (const [person, node] of Object.entries({
      sleepless_kaspar: 'home',
      fishmonger_alois: 'home',
      harbormaster_vavrinec: 'row',
      elder_ambroz: 'tide',
      mayor_ctirad: 'tide',
      boatman_ondra: 'stands',
      priestess_judita: 'kaspar',
      trader_blazena: 'stands',
    })) {
      expect(nodeOf(person, done), person).toBe(node);
      expect(nodeOf(person, done, { firstVisit: true }), person).toBe(node);
    }
    expect(nodeOf('tide_keeper_cenek', done)).toBe('stands');
    expect(nodeOf('ferrywoman_hata', done)).toBe('stands');
    const old = /moře (?:každý rok )?ustoupí|zase nevrátilo|couvá|mořský had!/i;
    const told = Object.keys(bundle.dialogues).flatMap((id) =>
      heardFrom(id, facts(done)).filter((text) => old.test(text)),
    );
    expect(told).toEqual([]);
  });

  it('Kašpar knows at the stone that somebody waits, and Alois whispers while he sleeps', () => {
    const until = (n: number) => [...EARLIER, ...CHAPTER.slice(0, n)];
    expect(nodeOf('sleepless_kaspar', until(4), { firstVisit: true })).toBe('first');
    expect(nodeOf('sleepless_kaspar', until(5))).toBe('brother');
    expect([4, 5, 6].map((n) => nodeOf('fishmonger_alois', until(n)))).toEqual([
      'looking',
      'looking',
      'whisper',
    ]);
    const rows = bundle.zones[ZONE]!.npcs.filter(({ npc }) => npc === 'npc.sleepless_kaspar');
    expect(rows.map(({ when }) => when)).toEqual([
      { quest_open: 'quest.second_word' },
      { quest_done: 'quest.last_row' },
    ]);
    // Beside his brother he counts no waves any more, and the plate says so.
    const guide = npcGuideOf(bundle).zones[ZONE]!.filter(({ id }) => id === 'npc.sleepless_kaspar');
    expect(guide.map(({ roleKey }) => bundle.i18n.cs[roleKey])).toEqual([
      'Počítá vlny',
      'Aloisův bratr',
    ]);
  });
});

describe('„Velká voda“ in the words of Brodec', () => {
  it('has a line of Čeněk and of Háta for every step and every aftermath', () => {
    const chain = chainOf(bundle.events, 'event.high_water')!;
    const states: [string, ChainFacts][] = [
      ...Object.keys(chain.steps).map((step): [string, ChainFacts] => [
        step,
        { step, aftermath: null },
      ]),
      ...Object.keys(chain.aftermaths).map((aftermath): [string, ChainFacts] => [
        aftermath === 'calm_water' ? 'calm' : aftermath,
        { step: null, aftermath },
      ]),
    ];
    expect(states).toHaveLength(5);
    for (const person of ['tide_keeper_cenek', 'ferrywoman_hata'])
      for (const [node, state] of states)
        expect(nodeOf(person, [...EARLIER, ...CHAPTER], { chain: state }), person).toBe(node);
  });
});

describe('what one sees at an object of a quest', () => {
  it('has words for every point of it, in the order they are used, and no others', () => {
    // `at_<n>`: words of the very place, castle.test.ts.
    const keys = Object.keys(bundle.i18n.cs ?? {}).filter(
      (key) => key.startsWith('quest_seen.') && !key.includes('.at_'),
    );
    const seen = new Map<string, number[]>();
    for (const key of keys) {
      const [, object = '', point] = key.split('.');
      seen.set(object, [...(seen.get(object) ?? []), Number(point)]);
    }
    const uses = (bundle.quests?.quests ?? []).flatMap(({ stages }) =>
      stages.flatMap(({ objectives }) => objectives.filter((one) => one.kind === 'use')),
    );
    expect(seen.size).toBeGreaterThan(0);
    for (const [object, points] of seen) {
      const use = uses.find((one) => one.object === object);
      expect(points.sort(), object).toEqual(
        Array.from({ length: use?.count ?? 0 }, (_, index) => index + 1),
      );
    }
  });

  it('is what the giver says afterwards', () => {
    const told = say('quest.old_shore.complete');
    for (const n of [1, 3]) {
      const [, words = ''] = /„(.+)“/u.exec(say(`quest_seen.shore_sticks.${n}`)) ?? [];
      expect(told).toContain(words);
    }
    const traps = say('quest.fish_and_light.complete');
    for (const word of ['bota', 'hrnek od čaje', 'krab']) expect(traps).toContain(word);
  });
});

describe('pearls', () => {
  it('every place somebody may look at says where they come from, with the numbers of the board', () => {
    const { boards, quests } = bundle.quests!;
    const board = boards.find(({ id }) => id === 'hata_board')!;
    const amounts = board.contracts.map(({ id, rewards }) => {
      const qty = rewards.items!.find(({ item }) => item === 'item.sea_pearl')!.qty;
      return { id, words: `${say(`${id}.name`)} ${NUMBERS[qty]!}`, qty };
    });
    expect(amounts.reduce((sum, { qty }) => sum + qty, 0)).toBe(7);
    expect(say('npc_text.ferrywoman_hata.a_pearls')).toContain('nejvýš sedm denně');
    const thing = say(bundle.items['item.sea_pearl']!.description_key!);
    expect(thing).toContain('Háta');
    for (const { id, qty, words } of amounts) {
      expect(thing).toContain(words);
      expect(say(`${id}.summary`)).toMatch(new RegExp(`Jsou za to ${NUMBERS[qty]!} perly`));
    }
    const wanted = quests.filter(({ stages }) =>
      stages.some(({ objectives }) =>
        objectives.some((own) => own.kind === 'deliver' && own.item === 'item.sea_pearl'),
      ),
    );
    expect(wanted).toHaveLength(10);
    for (const { id } of wanted) {
      expect(say(`${id}.obj.a`)).toContain('z Hátiných zakázek');
      expect(say(`${id}.summary`)).toMatch(/perel ze svých (?:denních )?zakázek/);
      for (const { words } of amounts) expect(say(`${id}.progress`)).toContain(words);
    }
  });

  it('hang one song over the sea, verse by verse, and the last one waits for Kašpar', () => {
    const { quests } = bundle.quests!;
    const { lights } = bundle.zones[ZONE]!.tide!;
    const own = lights!.slice(0, -1);
    expect(own).toHaveLength(ORDINALS.length);
    own.forEach(({ id, quest: questId }, i) => {
      const quest = quests.find((one) => one.id === questId)!;
      const [name] = say(`light.${id}.name`).split(',');
      expect(say(`${questId}.offer`)).toContain(`${ORDINALS[i]!} sloka`);
      expect(say(`${questId}.offer`), id).toContain(name!.slice(0, 4));
      if (i > 0) expect(quest.requires!.quests).toContain(own[i - 1]!.quest);
    });
    const last = lights!.at(-1)!.quest;
    expect(last).toBe('quest.last_row');
    // So Ondra may say what he saw behind the fog: whoever hung Mína's lamp has all nine.
    expect(quests.find(({ id }) => id === own.at(-1)!.quest)!.requires!.quests).toContain(last);
    expect(nodeOf('boatman_ondra', [...CHAPTER, ...own.map(({ quest }) => quest)])).toBe('blink');
    expect(new Set(own.map(({ quest }) => say(`${quest}.complete`))).size).toBe(own.length);
  });
});

it('a refusal at a cabin, at a stone (§3.7), at warm ground (V1), at a suit of armour and at a statue (HN, PV1) does not speak of a fire', () => {
  const own = Object.keys(bundle.i18n.cs).filter((key) => /^error\.encounter_\w+\.\w+$/.test(key));
  const models = new Set<string>(
    Object.values(bundle.encounters ?? {}).map(({ object }) => object.model),
  );
  expect(own).toHaveLength(15 + 12);
  for (const key of own) {
    const [reason, model] = key.slice('error.'.length).split('.');
    expect(say(`error.${reason!}`)).toBeTruthy();
    expect(models.has(model!), key).toBe(true);
    expect(say(key)).not.toMatch(/oheň|ohniš/i);
  }
});
