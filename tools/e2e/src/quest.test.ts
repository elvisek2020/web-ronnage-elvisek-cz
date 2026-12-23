import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { QuestEntry } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { distance } from './movement';
import {
  freshQuestPlayer,
  QUEST_CONTENT,
  questRewardTransactions,
  questsCommand,
  questsFromCli,
} from './quest';
import { applyQuestCompleted, applyQuestUpdate, questFingerprint, questViewOf } from './quest-view';

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../../content/${path}`, import.meta.url)), 'utf8');
/** The YAML of the list entry (indented by two spaces) that holds `id: <id>`. */
const entryIn = (yaml: string, id: string) =>
  yaml.split(/\n {2}- /).find((entry) => new RegExp(`\\bid: ${id}\\b`).test(entry)) ?? '';

describe('quest scenario constants', () => {
  const chapter = read('quests/chapter_1.yaml');

  it('match the placed people', () => {
    const zone = read('zones/greenhollow.yaml');
    const { matej, hynek, miluna, vesna } = QUEST_CONTENT;
    for (const npc of [matej, hynek, miluna, vesna]) {
      expect(zone).toMatch(
        new RegExp(`npc: ${npc.id.replace('.', '\\.')}, x: ${npc.x}, z: ${npc.z},`),
      );
    }
  });

  it('match the first four quests of the story', () => {
    const { first, honey, thyme, wolves, hynek, miluna, vesna, matej } = QUEST_CONTENT;
    const yaml = entryIn(chapter, first.id);
    expect(yaml).toContain(`giver: ${matej.id}`);
    expect(yaml).toContain(`turn_in: ${hynek.id}`);
    expect(yaml).toContain(`npc: ${vesna.id}`);
    expect(yaml).toMatch(new RegExp(`xp: ${first.xp}\\b`));
    expect(yaml).toMatch(new RegExp(`currency: ${first.gold}\\b`));
    expect(yaml).toContain(`{ item: ${first.item}, qty: ${first.qty} }`);
    expect(entryIn(chapter, honey.id)).toMatch(
      new RegExp(`turn_in: ${miluna.id}[\\s\\S]*${honey.mob}\\], count: ${honey.kills}\\b`),
    );
    expect(entryIn(chapter, thyme.id)).toMatch(
      new RegExp(`object: ${thyme.object}, count: ${thyme.uses}\\b`),
    );
    const hunt = entryIn(chapter, wolves.id);
    expect(hunt).toContain(`{ id: a, kind: visit, area: ford }`);
    expect(hunt).toContain(`mobs: [${wolves.mobs[0]}], count: ${wolves.kills}`);
    expect(hunt).toContain(wolves.reward);
  });

  it('match the points of the herbs, farther apart than their reach', () => {
    const yaml = entryIn(read('quests/objects.yaml'), QUEST_CONTENT.thyme.object);
    const { points } = QUEST_CONTENT.thyme;
    expect(points).toHaveLength(QUEST_CONTENT.thyme.uses);
    points.forEach((point, n) => {
      expect(yaml).toContain(`{ x: ${point.x}, z: ${point.z} }`);
      for (const other of points.slice(n + 1)) expect(distance(point, other)).toBeGreaterThan(6);
    });
  });

  it('match the board of Lipovec', () => {
    const { board, matej } = QUEST_CONTENT;
    const yaml = read('quests/contracts.yaml');
    const lipovec = yaml.slice(yaml.indexOf('id: lipovec'), yaml.indexOf('id: smolna'));
    expect(lipovec).toContain(matej.id);
    expect(lipovec).toMatch(new RegExp(`per_day: ${board.perDay}\\b`));
    const ids = [...lipovec.matchAll(/id: (contract\.\w+)[\s\S]*?min_level: (\d+)/g)];
    expect(ids.map(([, id, level]) => ({ id, level: Number(level) }))).toEqual(board.contracts);
    expect(read('quests/rules.yaml')).toMatch(new RegExp(`max_per_day: ${board.maxPerDay}\\b`));
  });
});

describe('quest scenario helpers', () => {
  const entry = (questId: string, over: Partial<QuestEntry> = {}): QuestEntry => ({
    questId,
    period: '',
    stage: 0,
    counts: {},
    ...over,
  });
  const view = questViewOf({
    available: true,
    day: '2026-12-23',
    resetInS: 1,
    acceptedToday: 0,
    active: [entry('quest.a')],
    done: [],
    doneToday: [],
  });

  it('keeps the log like a client', () => {
    const more = applyQuestUpdate(view, {
      change: 'accepted',
      questId: 'contract.b',
      entry: entry('contract.b', { period: '2026-12-23' }),
    });
    const moved = applyQuestUpdate(more, {
      change: 'progress',
      questId: 'quest.a',
      entry: entry('quest.a', { counts: { a: 1 } }),
    });
    expect(moved.active.map((q) => [q.questId, q.counts.a])).toEqual([
      ['quest.a', 1],
      ['contract.b', undefined],
    ]);
    const reward = { xp: 1, sp: 0, currency: 0, items: [], next: null };
    const done = applyQuestCompleted(
      applyQuestCompleted(moved, { questId: 'quest.a', period: '', ...reward }),
      { questId: 'contract.b', period: '2026-12-23', ...reward },
    );
    expect(done).toMatchObject({ active: [], done: ['quest.a'], doneToday: ['contract.b'] });
    const dropped = applyQuestUpdate(view, {
      change: 'abandoned',
      questId: 'quest.a',
      entry: null,
    });
    expect(dropped.active).toEqual([]);
  });

  it('compares the log of the client with the one of the CLI', () => {
    const active = [entry('quest.b'), entry('quest.a', { counts: { b: 2, a: 1 }, points: {} })];
    const cli = questsFromCli(
      `> pnpm header\n${JSON.stringify({
        active: [
          { ...entry('quest.a', { counts: { a: 1, b: 2 } }), points: {}, acceptedAt: 'x' },
          { ...entry('quest.b'), points: { a: [] } },
        ],
        done: [
          { questId: 'quest.c', period: '', xpApplied: true },
          { questId: 'contract.d', period: '2026-12-23', xpApplied: false },
        ],
      })}`,
    );
    expect(questFingerprint(cli)).toBe(questFingerprint({ active, done: ['quest.c'] }));
    expect(cli.unpaid).toEqual(['contract.d']);
    expect(questFingerprint({ active: [active[0]!], done: [] })).not.toBe(questFingerprint(cli));
  });

  it('counts transactions per quest', () => {
    const row = (txId: string, sourceRef: string, reason = 'quest_reward') => ({
      txId,
      sourceRef,
      reason,
    });
    const rows = [
      row('1', 'quest:a'),
      row('1', 'quest:a'),
      row('2', 'quest:b'),
      row('3', 'x', 'loot'),
    ];
    expect(questRewardTransactions(JSON.stringify(rows))).toEqual({ 'quest:a': 1, 'quest:b': 1 });
  });

  it('derives the CLI from the inventory one', () => {
    expect(questsCommand({}).at(-1)).toBe('quests');
    const inventory = 'docker compose exec -T server node dist/inventory.js';
    expect(questsCommand({ RONNAGE_E2E_INVENTORY_CMD: inventory }).at(-1)).toBe('dist/quests.js');
    expect(questsCommand({ RONNAGE_E2E_QUESTS_CMD: 'x y' })).toEqual(['x', 'y']);
    expect(() => questsCommand({ RONNAGE_E2E_INVENTORY_CMD: 'wrapper' })).toThrow(/QUESTS_CMD/);
  });

  it('makes a fresh player with a letters-only name', () => {
    const player = freshQuestPlayer();
    expect(player.characterName).toMatch(/^Poutnik[a-z]{7}$/);
    expect(player.email).toMatch(/@ronnage\.test$/);
  });
});
