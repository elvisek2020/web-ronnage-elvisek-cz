/**
 * R3 (docs/milestones/R3.md, ADR 0093): the trace of the zone room, answers (see zone-trace.test.ts). Without a question a player is refused, staff
 * lends itself a branch, and an answer that lies in the database comes back; with one it is given, changed and learned further. Whoever has
 * none is not mentioned in any other trace.
 */
import { type ContentBundle, SkillSchema } from '@ronnage/content-schema';
import {
  TEST_ENCOUNTER_ID,
  TEST_ENCOUNTER_QUEST_ID,
  TEST_MARK_RULES,
  testFormOf,
  withTestBranches,
} from '@ronnage/sim/testing';
import { SKILL } from './support-skills';
import { scene } from './support-trace';
import {
  AT_DUMMY,
  BETWEEN,
  CANDLE,
  DUMMY,
  FIRE,
  TEACHER,
  TRACE_CONTENT,
  withLampQuestion,
  withLongWays,
  withQuickEnd,
  withSummit,
} from './support-trace-world';

const ANSWERS = { deps: { content: withTestBranches(TRACE_CONTENT) } };

/** Who stays lights a lamp in the place of his guard, who goes gets the blow and the bolt back with it. */
function withLamp(content: ContentBundle): ContentBundle {
  const guard = (answer: 'stay' | 'go') => content.skills[testFormOf(SKILL.guard, answer)]!;
  const lamp = SkillSchema.parse({
    ...guard('stay'),
    cast_time_s: 0.5,
    ground: {
      ...{ shape: { kind: 'circle', r: 5 }, at: 'self', pulses: 3, every_s: 1 },
      ...{ max_targets: 5, friends: true },
    },
    effects: [
      { kind: 'shield', power: 20, scaling: 0, stat: 'matk', duration_s: 1.3 },
      { kind: 'mana', power: 2 },
    ],
  });
  const again = SkillSchema.parse({
    ...guard('go'),
    effects: [
      { kind: 'ready', skills: [SKILL.strike, SKILL.bolt].map((id) => testFormOf(id, 'go')) },
    ],
  });
  return {
    ...content,
    skills: { ...content.skills, [lamp.id]: lamp, [again.id]: again },
    balance: { ...content.balance, marks: TEST_MARK_RULES },
  };
}
const BUTTONS = { deps: { content: withLamp(withTestBranches(withLongWays(TRACE_CONTENT))) } };

scene(
  'branches',
  'nobody asks a player; staff plays with a lent answer, others see it, and it goes with the character',
  async (t) => {
    const chief = t.character('Spravce', { ...BETWEEN, level: 5 });
    t.moderation.setRole(chief.accountId, 'gm');
    const a = await t.join(t.character('Alfa', { ...AT_DUMMY, level: 5 }));
    const s = await t.join(chief);
    await t.step(3);
    t.say(a, 'branch_choose', { answer: 'stay' });
    t.say(a, 'gm_command', { cmd: 'answer', answer: 'stay', rank: 3 });
    await t.step(11);
    t.say(a, 'branch_learn', { rank: 2 });
    t.say(s, 'gm_command', { cmd: 'answer', answer: 'stay', rank: 1 });
    await t.step(11);
    // Two quick taps, the row of the first one takes its time: the last tap counts.
    const held = t.hold('moderation.appendAudit', 'call', 1);
    t.say(s, 'gm_command', { cmd: 'answer', answer: 'stay', rank: 2 });
    t.say(s, 'gm_command', { cmd: 'answer', answer: 'go', rank: 3 });
    await t.step(3);
    await held.release();
    await t.step(6);
    // The same once more changes nothing.
    t.say(s, 'gm_command', { cmd: 'answer', answer: 'go', rank: 3 });
    await t.step(6);
    await t.drop(s);
    await t.step(3);
    const back = await t.back(s);
    await t.step(3);
    t.say(back, 'gm_command', { cmd: 'answer', answer: null, rank: 1 });
    await t.step(6);
    t.say(back, 'gm_command', { cmd: 'answer', answer: 'go', rank: 1 });
    await t.step(6);
    await t.leave(back);
    await t.step(3);
    const again = await t.join(chief);
    await t.step(3);
    // The role goes while an answer is lent: the next command of the account notices.
    t.say(again, 'gm_command', { cmd: 'answer', answer: 'stay', rank: 2 });
    await t.step(6);
    t.moderation.setRole(chief.accountId, 'player');
    t.say(again, 'gm_command', { cmd: 'answer', answer: 'stay', rank: 3 });
    await t.step(6);
    await t.leave(again);
    await t.leave(a);
    await t.step(3);
  },
  ANSWERS,
);

scene(
  'branches-stored',
  'the stored answer comes back one step after the character, also to a second window, and no save writes it again',
  async (t) => {
    const alfa = t.character('Alfa', { ...BETWEEN, level: 5, answer: 'stay', answerRank: 2 });
    await t.join(alfa);
    const b = await t.join(t.character('Beta', { ...AT_DUMMY, level: 5 }));
    await t.step(3);
    await t.join(alfa);
    await t.step(3);
    await t.leave(b);
    await t.step(3);
  },
  ANSWERS,
);

scene(
  'branches-gone',
  'a content without branches leaves a stored answer alone and lends none',
  async (t) => {
    const chief = t.character('Spravce', { ...BETWEEN, answer: 'go', answerRank: 1 });
    t.moderation.setRole(chief.accountId, 'admin');
    const s = await t.join(chief);
    await t.step(3);
    t.say(s, 'gm_command', { cmd: 'answer', answer: 'stay', rank: 1 });
    await t.step(6);
    await t.leave(s);
    await t.step(3);
  },
);

scene(
  'branches-buttons',
  'the messages of a button carry its old name, those of a cast and a blow the new one; another answer in the middle of a walk and of a cast; buttons ready again',
  async (t) => {
    const chief = t.character('Spravce', { x: 60, z: 60, level: 5 });
    t.moderation.setRole(chief.accountId, 'gm');
    const s = await t.join(chief);
    await t.join(t.character('Beta', { ...AT_DUMMY, level: 5 }));
    await t.step(3);
    const dummy = t.mob(DUMMY.id);
    const lend = async (answer: 'stay' | 'go' | null) => {
      t.say(s, 'gm_command', { cmd: 'answer', answer, rank: 3 });
      await t.step(2);
    };
    const press = (skillId: string, seq: number) =>
      t.say(s, 'skill_use', { skillId, targetId: dummy, seq });
    await lend('go');
    // Nobody presses the new skill by its own name.
    press(testFormOf(SKILL.bolt, 'go'), 1);
    await t.step(2);
    // From 22 m he walks to 15, and there it is the bolt of nobody any more.
    press(SKILL.bolt, 2);
    await t.step(3);
    await lend(null);
    await t.step(4);
    await lend('go');
    press(SKILL.bolt, 3);
    await t.until(s, 'cast', 30);
    await lend('stay');
    await t.until(s, 'cast_end', 15);
    await t.step(3);
    press(SKILL.bolt, 4);
    await t.step(12);
    press(SKILL.bolt, 5);
    await t.step(12);
    await lend('go');
    press(SKILL.guard, 6);
    await t.step(6);
  },
  BUTTONS,
);

scene(
  'branches-light',
  'a light for friends: everybody near sees it, whoever stands in it gets his shield with every pulse',
  async (t) => {
    const chief = t.character('Spravce', { x: 60, z: 60, level: 5 });
    t.moderation.setRole(chief.accountId, 'gm');
    const s = await t.join(chief);
    await t.join(t.character('Beta', { x: 62, z: 60 }));
    await t.join(t.character('Dana', { x: 70, z: 60 }));
    await t.step(3);
    t.say(s, 'gm_command', { cmd: 'answer', answer: 'stay', rank: 3 });
    await t.step(2);
    t.say(s, 'skill_use', { skillId: SKILL.guard, seq: 1 });
    await t.until(s, 'ground_mark_end', 10);
    await t.until(s, 'ground_mark_end', 30);
    await t.step(15);
  },
  BUTTONS,
);

/** The guardian of the fixture lends „Zůstanu“ to whoever calls him. */
function withLending(content: ContentBundle): ContentBundle {
  const { encounters, ...rest } = withSummit(withQuickEnd(content));
  const flame = encounters![TEST_ENCOUNTER_ID]!;
  return withTestBranches({
    ...rest,
    encounters: { [TEST_ENCOUNTER_ID]: { ...flame, lends: 'stay' } },
  });
}

scene(
  'branches-trial',
  'a fight lends the other answer: its owner is told, also after a lost connection, others see his own one all the time',
  async (t) => {
    const at = { x: FIRE.x + 1, z: FIRE.z };
    const alfa = t.character('Alfa', { ...at, level: 5, answer: 'go', answerRank: 2 });
    await t.does(alfa, TEST_ENCOUNTER_QUEST_ID);
    const a = await t.join(alfa);
    await t.join(t.character('Beta', { x: FIRE.x + 3, z: FIRE.z + 1 }));
    await t.step(3);
    t.say(a, 'encounter_start', { id: TEST_ENCOUNTER_ID });
    await t.step(6);
    await t.drop(a);
    await t.step(2);
    const back = await t.back(a);
    await t.step(4);
    t.say(back, 'skill_use', { skillId: SKILL.guard, seq: 1 });
    await t.step(3);
    t.say(back, 'move_to', { x: FIRE.x, z: FIRE.z + 20, seq: 2 });
    await t.until(back, 'branch_state', 60);
    await t.step(3);
  },
  { deps: { content: withLending(TRACE_CONTENT) } },
);

scene(
  'branches-answer',
  'an answer and two buttons go into one write with their points; another answer takes a candle first; a lost save, a takeover and a quick return bring nothing back',
  async (t) => {
    const at = { x: FIRE.x + 1, z: FIRE.z };
    const alfa = t.character('Alfa', { ...at, level: 5, sp: 250 });
    t.did(alfa, TEST_ENCOUNTER_QUEST_ID);
    await t.owns(alfa, [{ op: 'create', itemId: CANDLE, qty: 2, slot: 'bag:5' }]);
    const a = await t.join(alfa);
    await t.join(t.character('Beta', { x: FIRE.x + 3, z: FIRE.z + 1 }));
    await t.step(3);
    t.say(a, 'branch_learn', { rank: 2 });
    await t.step(11);
    t.say(a, 'branch_choose', { answer: 'stay' });
    await t.step(11);
    // At the lamp nobody teaches it, she does.
    t.say(a, 'branch_learn', { rank: 2 });
    await t.step(11);
    t.say(a, 'npc_interact', { npcId: TEACHER });
    await t.step(3);
    // The database does not take it: the next save has both, the points and the button.
    t.spoil('characters.saveState', { error: 'down' });
    t.say(a, 'branch_learn', { rank: 2 });
    await t.step(11);
    t.say(a, 'branch_learn', { rank: 3 });
    await t.step(11);
    await t.autosave();
    // A second window whose row was read before that save.
    const held = t.hold('characters.findOwned', 'answer', 1);
    const joining = t.joining(alfa);
    await t.step(1);
    await held.release();
    const b = (await joining)!;
    await t.step(3);
    t.say(b, 'branch_choose', { answer: 'go' });
    await t.step(11);
    t.spoil('inventory.apply', { error: 'down' });
    t.say(b, 'branch_choose', { answer: 'stay' });
    await t.step(11);
    t.say(b, 'branch_choose', { answer: 'stay' });
    await t.step(2);
    // Gone before the last save is through, back at once.
    const slow = t.hold('characters.saveState', 'call', 1);
    t.leaveNow(b);
    await t.step(2);
    await slow.release();
    const c = await t.join(alfa);
    await t.step(3);
    await t.leave(c);
    await t.step(3);
  },
  { deps: { content: withLampQuestion(TRACE_CONTENT) } },
);
