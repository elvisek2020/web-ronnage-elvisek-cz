import type { ContentBundle, Quest } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { CommandResult, EntityId, SimEvents } from '../../core';
import { contextOf, runTicks, TEST_KEEPER_ID, testFormOf, withTestBranches } from '../../testing';
import { eventsOf } from '../../testing/inventory-fixture';
import { questWorld, type QuestWorld } from '../../testing/quest-world';
import { ANSWERS_COMMANDS } from '../answers';
import { dialogueViewOf } from '../npc';
import {
  answerNowOf,
  Branch,
  BRANCHES_COMMANDS,
  branchStateOf,
  lendForTrial,
  ownAnswerOf,
  ranksOf,
  skillFormOf,
  skillPlaceOf,
} from './index';

const asked: Quest = {
  id: 'quest.test_asked',
  category: 'side',
  min_level: 1,
  giver: TEST_KEEPER_ID,
  stages: [{ objectives: [{ id: 'a', kind: 'answer' }] }],
  rewards: { xp: 0, sp: 0, currency: 1 },
};

const branchWorld = (
  options: { extra?: Quest[]; change?: (c: ContentBundle) => ContentBundle } = {},
) =>
  questWorld({
    ...(options.extra ? { extra: options.extra } : {}),
    change: (content) => (options.change ?? ((same) => same))(withTestBranches(content)),
  });
const run = (world: QuestWorld, type: string, payload: unknown, actor: EntityId | null = null) =>
  world.run(type, actor, payload);
const reasonOf = (result: CommandResult) => (result.ok ? 'ok' : result.reason);
const changes = (world: QuestWorld): SimEvents['branches.changed'][] =>
  eventsOf(world.log, 'branches.changed');

const classSkills = (world: QuestWorld): readonly string[] =>
  Object.values(world.sim.content.classes)[0]!.skills;

describe('branches: the answer of a character', () => {
  it('nobody has one, and then nothing is different', () => {
    const world = branchWorld();
    const player = world.join('char-a');
    const ctx = contextOf(world.sim);
    expect(ctx.world.has(player, Branch)).toBe(false);
    expect(branchStateOf(ctx.world, player)).toBeNull();
    expect(answerNowOf(ctx.world, player)).toBeNull();
    for (const id of classSkills(world)) expect(skillFormOf(ctx, player, id)).toBe(id);
    expect(changes(world)).toEqual([]);
    // Somebody who is gone, too.
    expect(branchStateOf(ctx.world, 99_999)).toBeNull();
    expect(skillFormOf(ctx, 99_999, 'skill.any')).toBe('skill.any');
    expect(ranksOf(ctx, 99_999)).toBe(0);
  });

  it('the stored one comes back, never with more buttons than the content has', () => {
    const world = branchWorld();
    const player = world.join('char-a');
    const ctx = contextOf(world.sim);
    const most = ranksOf(ctx, player);
    expect(most).toBeGreaterThan(0);
    const restore = (rank: number) =>
      run(world, BRANCHES_COMMANDS.restore, { entity: player, answer: 'stay', rank });
    expect(restore(3)).toEqual({ ok: true });
    expect(branchStateOf(ctx.world, player)).toEqual({ answer: 'stay', rank: most });
    const [place] = classSkills(world);
    const form = testFormOf(place!, 'stay');
    expect(skillFormOf(ctx, player, place!)).toBe(form);
    expect(skillPlaceOf(ctx, player, form)).toBe(place);
    const now = { answer: 'stay', rank: most };
    expect(changes(world)).toEqual([{ entity: player, cause: 'restore', before: null, now }]);
    // Once more changes nothing and says nothing.
    restore(3);
    expect(changes(world)).toHaveLength(1);
  });

  it('only the server restores and lends, and only to somebody who can have an answer', () => {
    const world = branchWorld();
    const player = world.join('char-a');
    const whole = { entity: player, answer: 'go', rank: 1 };
    for (const type of [BRANCHES_COMMANDS.restore, BRANCHES_COMMANDS.lend]) {
      expect(reasonOf(run(world, type, whole, player))).toBe('forbidden');
      expect(reasonOf(run(world, type, { ...whole, entity: 99_999 }))).toBe('invalid');
      expect(reasonOf(run(world, type, { ...whole, rank: 0 }))).toBe('invalid');
      expect(reasonOf(run(world, type, { ...whole, answer: 'both' }))).toBe('invalid');
    }
    const without = questWorld();
    const other = without.join('char-a');
    expect(
      reasonOf(run(without, BRANCHES_COMMANDS.lend, { entity: other, answer: 'go', rank: 1 })),
    ).toBe('unavailable');
    expect(branchStateOf(without.sim.world, other)).toBeNull();
  });

  it('without a question to choose and to learn is refused for everybody', () => {
    const world = branchWorld();
    const player = world.join('char-a');
    const { choose, learn } = ANSWERS_COMMANDS;
    expect(reasonOf(run(world, choose, { answer: 'stay' }, player))).toBe('unavailable');
    expect(reasonOf(run(world, learn, { rank: 2 }, player))).toBe('unavailable');
    for (const [type, payload, actor] of [
      [choose, { answer: 'stay' }, null],
      [choose, { answer: null }, player],
      [learn, { rank: 9 }, player],
      [learn, { rank: 2 }, 99_999],
    ] as const)
      expect(reasonOf(run(world, type, payload, actor)), JSON.stringify(payload)).toBe('invalid');
    expect(branchStateOf(world.sim.world, player)).toBeNull();
  });
});

describe('branches: a lent answer', () => {
  it('lies over the own one and leaves it as it is, the trial over the one of staff', () => {
    const world = branchWorld();
    const player = world.join('char-a');
    const ctx = contextOf(world.sim);
    const lend = (answer: 'stay' | 'go' | null, rank = 1) =>
      run(world, BRANCHES_COMMANDS.lend, { entity: player, answer, rank });
    run(world, BRANCHES_COMMANDS.restore, { entity: player, answer: 'stay', rank: 1 });

    expect(lend('go')).toEqual({ ok: true });
    const own = { answer: 'stay', rank: 1 };
    const staff = { answer: 'go', rank: 1, by: 'staff' };
    expect(branchStateOf(ctx.world, player)).toEqual({ ...own, lent: staff });
    expect(ownAnswerOf(ctx.world, player)).toBe('stay');
    const [place] = classSkills(world);
    expect(skillFormOf(ctx, player, place!)).toBe(testFormOf(place!, 'go'));

    expect(lendForTrial(ctx, player, 'stay')).toBe(true);
    expect(lendForTrial(ctx, player, 'stay')).toBe(false);
    const trial = { answer: 'stay', rank: 1, by: 'trial' };
    expect(branchStateOf(ctx.world, player)).toEqual({ ...own, lent: trial });
    // What lies under it may change meanwhile.
    lend(null);
    expect(branchStateOf(ctx.world, player)).toEqual({ ...own, lent: trial });
    expect(lendForTrial(ctx, player, null)).toBe(true);
    expect(branchStateOf(ctx.world, player)).toEqual(own);
    expect(changes(world).map(({ cause }) => cause)).toEqual([
      'restore',
      'staff',
      'trial',
      'staff',
      'trial',
    ]);
  });

  it('given back without an own one, nothing is left', () => {
    const world = branchWorld();
    const player = world.join('char-a');
    const lend = (answer: 'go' | null) =>
      run(world, BRANCHES_COMMANDS.lend, { entity: player, answer, rank: 2 });
    lend('go');
    expect(world.sim.world.has(player, Branch)).toBe(true);
    lend(null);
    expect(world.sim.world.has(player, Branch)).toBe(false);
    expect(changes(world).at(-1)).toMatchObject({ now: null });
  });
});

describe('who asks for the own answer', () => {
  const talking = (content: ContentBundle): ContentBundle => {
    const dialogue = content.dialogues['dialogue.test_keeper']!;
    dialogue.start = [{ when: { answer: 'go' }, node: 'dark' }, { node: 'hello' }];
    dialogue.nodes['dark'] = { ...dialogue.nodes['hello']!, text_key: 'npc_text.test.dark' };
    return content;
  };

  it('people, and a lent one is none', () => {
    const world = branchWorld({ change: talking });
    const node = (answer: 'stay' | 'go' | null, type: string = BRANCHES_COMMANDS.restore) => {
      const player = world.join(`char-${type}-${answer}`);
      if (answer) run(world, type, { entity: player, answer, rank: 1 });
      world.talk(player, TEST_KEEPER_ID);
      return dialogueViewOf(contextOf(world.sim), player)?.node;
    };
    expect(node(null)).toBe('hello');
    expect(node('stay')).toBe('hello');
    expect(node('go')).toBe('dark');
    expect(node('go', BRANCHES_COMMANDS.lend)).toBe('hello');
  });

  it('the objective „answer“', () => {
    const world = branchWorld({ extra: [asked] });
    const player = world.join('char-a');
    expect(world.accept(player, asked.id)).toEqual({ ok: true });
    const payload = { entity: player, answer: 'stay', rank: 1 };
    run(world, BRANCHES_COMMANDS.lend, payload);
    runTicks(world.sim, 2);
    expect(eventsOf(world.log, 'quests.ready')).toEqual([]);
    run(world, BRANCHES_COMMANDS.restore, payload);
    expect(eventsOf(world.log, 'quests.ready')).toEqual([{ entity: player, questId: asked.id }]);
  });
});
