/**
 * P6 (docs/milestones/P6.md §4): the ranks IV to VI in the room while they sleep. Whoever has paid for some keeps them, staff plays with all six, and with
 * the content as it is shipped (`pnpm content:build` first) nobody can learn one.
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type ContentBundle, parseContentBundle } from '@ronnage/content-schema';
import {
  branchStateOf,
  findPlayerEntity,
  progressOf,
  ruleOf,
  skillFormOf,
  type World,
} from '@ronnage/sim';
import { TEST_ENCOUNTER_QUEST_ID, withTestDeeper } from '@ronnage/sim/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { type Link, Trace, type TraceOptions } from './support-trace';
import {
  BETWEEN,
  CANDLE,
  FIRE,
  TEACHER,
  TRACE_CONTENT,
  withLampQuestion,
} from './support-trace-world';

const AT_LAMP = { x: FIRE.x + 1, z: FIRE.z };
const ASLEEP = withTestDeeper(withLampQuestion(TRACE_CONTENT), 3);

let t: Trace;
async function open(options: TraceOptions): Promise<Trace> {
  t = new Trace(options);
  await t.open();
  return t;
}
afterEach(() => t.close());

const messagesOf = <T>({ got }: Link, type: string): T[] =>
  got.filter((one) => one.type === type).map(({ message }) => message as T);
const reasonsOf = (link: Link) =>
  messagesOf<{ reason: string }>(link, 'branch_rejected').map(({ reason }) => reason);
const entityOf = (world: World, { character }: Link) => findPlayerEntity(world, character.id)!;

describe('a rank that is paid for and closed', () => {
  it('waits: neither a candle, a save nor another visit makes it smaller, and it does nothing', async () => {
    await open({ deps: { content: ASLEEP } });
    const alfa = t.character('Alfa', {
      ...{ ...AT_LAMP, level: 9, sp: 5000, answer: 'stay' as const, answerRank: 5 },
    });
    t.did(alfa, TEST_ENCOUNTER_QUEST_ID);
    await t.owns(alfa, [{ op: 'create', itemId: CANDLE, qty: 1, slot: 'bag:5' }]);
    const rowOf = () => {
      const { answer, answerRank, sp } = t.characters.records.get(alfa.id)!;
      return { answer, answerRank, sp };
    };
    const link = await t.join(alfa);
    await t.step(3);
    expect(messagesOf(link, 'branch_state')).toMatchObject([{ answer: 'stay', rank: 5 }]);
    const { sim } = t;
    const entity = entityOf(sim.world, link);
    const [place] = sim.content.classes[alfa.classId]!.skills;
    const form = skillFormOf(sim, entity, place!);
    expect(form).not.toBe(place);
    expect(ruleOf(sim, entity, form)).toBeNull();

    t.say(link, 'npc_interact', { npcId: TEACHER });
    await t.step(3);
    for (const rank of [4, 6]) {
      t.say(link, 'branch_learn', { rank });
      await t.step(11);
    }
    expect(reasonsOf(link)).toEqual(['not_next', 'not_next']);

    t.say(link, 'branch_choose', { answer: 'go' });
    await t.step(11);
    expect(rowOf()).toEqual({ answer: 'go', answerRank: 5, sp: 5000 });
    await t.autosave();
    await t.leave(link);
    await t.step(3);
    expect(rowOf()).toEqual({ answer: 'go', answerRank: 5, sp: 5000 });
    const again = await t.join(alfa);
    await t.step(3);
    expect(messagesOf(again, 'branch_state')).toMatchObject([{ answer: 'go', rank: 5 }]);
  });
});

describe('staff', () => {
  it('lends itself all six while they sleep: a row first, then the rules; nothing of it is stored', async () => {
    await open({ deps: { content: ASLEEP } });
    const chief = t.character('Spravce', { ...BETWEEN, level: 1 });
    t.moderation.setRole(chief.accountId, 'gm');
    const link = await t.join(chief);
    await t.step(3);
    t.say(link, 'gm_command', { cmd: 'answer', answer: 'stay', rank: 6 });
    await t.step(6);
    expect(messagesOf(link, 'branch_state')).toEqual([
      { answer: null, rank: 0, lent: { answer: 'stay', rank: 6, by: 'staff' } },
    ]);
    const audit = () => t.moderation.audit().map(({ command, params }) => ({ command, params }));
    expect(audit()).toEqual([{ command: 'answer', params: { answer: 'stay', rank: 6 } }]);
    const { sim } = t;
    const entity = entityOf(sim.world, link);
    const rules = sim.content.classes[chief.classId]!.skills.slice(0, 3).map(
      (place) => ruleOf(sim, entity, skillFormOf(sim, entity, place))?.kind,
    );
    expect(rules).toEqual(['swallows_first', 'one_rune_is_enough', 'next_cast_at_once']);
    // There is no seventh: the message itself is wrong, no row is written.
    t.say(link, 'gm_command', { cmd: 'answer', answer: 'go', rank: 7 });
    await t.step(6);
    expect(audit()).toHaveLength(1);
    expect(branchStateOf(sim.world, entity)?.lent).toMatchObject({ answer: 'stay', rank: 6 });
    await t.leave(link);
    await t.step(3);
    expect(t.characters.records.get(chief.id)).toMatchObject({ answer: null, answerRank: 0 });
  });
});

const BUNDLE = fileURLToPath(new URL('../../../content/dist/content.bundle.json', import.meta.url));
const ALZBETA = 'npc.keeper_alzbeta';

describe.skipIf(!existsSync(BUNDLE))('the content as it is shipped', () => {
  const shipped = (): ContentBundle => parseContentBundle(JSON.parse(readFileSync(BUNDLE, 'utf8')));

  /** Somebody of level 23 with three buttons and 200 000 points asks Alžběta for the fourth rank. */
  async function asks(content: ContentBundle) {
    const zoneId = 'zone.greenhollow';
    await open({ deps: { content, zoneId } });
    const { x, z } = content.zones[zoneId]!.npcs.find(({ npc }) => npc === ALZBETA)!;
    const classId = 'class.warden';
    const alfa = t.character('Alfa', {
      ...{ x: x - 0.5, z: z + 1.5, zoneId, classId, level: 23, sp: 200_000 },
      ...{ answer: 'stay' as const, answerRank: 3 },
    });
    t.did(alfa, content.branches!.question!.quest);
    const link = await t.join(alfa);
    await t.step(3);
    t.say(link, 'npc_interact', { npcId: ALZBETA });
    await t.step(5);
    expect(messagesOf(link, 'npc_dialogue')).not.toEqual([]);
    t.say(link, 'branch_learn', { rank: 4 });
    await t.step(5);
    const { world } = t.sim;
    const entity = entityOf(world, link);
    return {
      reasons: reasonsOf(link),
      rank: branchStateOf(world, entity)?.rank,
      sp: progressOf(world, content, entity)?.sp,
    };
  }

  it('sleeps: rank 4 is `not_next`, whatever somebody has', async () => {
    const content = shipped();
    expect(content.branches!.open_ranks).toBe(3);
    expect(await asks(content)).toEqual({ reasons: ['not_next'], rank: 3, sp: 200_000 });
  });

  it('and nothing but that one number holds it', async () => {
    const content = shipped();
    const branches = { ...content.branches!, open_ranks: 4 };
    expect(await asks({ ...content, branches })).toEqual({ reasons: [], rank: 4, sp: 170_000 });
  });
});
