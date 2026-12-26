/**
 * R2.2 (docs/milestones/R2.md §11.3): the trace of the zone room, part 9: what the skills of the levels 16, 18 and 20 put on
 * the wire (see zone-trace.test.ts).
 */
import { scene } from './support-trace';
import {
  LATE_SKILLS,
  POST,
  TRACE_CONTENT,
  withLateSkills,
  withLongWays,
} from './support-trace-world';

const YARD = { deps: { content: withLongWays(withLateSkills(TRACE_CONTENT)) } };

scene(
  'late-skills',
  'a run and a blow refused in words, then done; help for whoever is near; a spark that jumps; a blink everybody near hears of',
  async (t) => {
    const a = await t.join(t.character('Alfa', { x: 20, z: 60, heading: 0 }));
    // Beside him, and out of sight for the whole scene.
    await t.join(t.character('Beta', { x: 24, z: 60 }));
    await t.join(t.character('Dana', { x: 90, z: 60 }));
    await t.step(3);
    const post = t.mob(POST.id);
    t.say(a, 'skill_use', { skillId: LATE_SKILLS.finisher, targetId: post, seq: 1 });
    await t.step(2);
    // Keys held down on the way, and turned while he runs.
    t.say(a, 'steer', { angle: 32768, seq: 2 });
    await t.step(2);
    t.say(a, 'skill_use', { skillId: LATE_SKILLS.charge, targetId: post, seq: 3 });
    await t.step(1);
    t.say(a, 'steer', { angle: 30000, seq: 4 });
    await t.step(8);
    await t.step(35);
    t.say(a, 'skill_use', { skillId: LATE_SKILLS.charge, targetId: post, seq: 5 });
    await t.step(1);
    t.say(a, 'skill_use', { skillId: LATE_SKILLS.chain, targetId: t.mob(POST.id, 1), seq: 6 });
    await t.step(12);
    t.say(a, 'skill_use', { skillId: LATE_SKILLS.finisher, targetId: post, seq: 7 });
    await t.step(12);
    t.say(a, 'target', { entityId: post });
    t.say(a, 'skill_use', { skillId: LATE_SKILLS.step });
    await t.step(12);
    t.say(a, 'skill_use', { skillId: LATE_SKILLS.oath });
    await t.step(25);
  },
  YARD,
);

scene(
  'late-mark',
  'a mark that strikes again: a warning, then one of its own that says when; whoever comes or comes back in the middle hears the rest',
  async (t) => {
    const a = await t.join(t.character('Alfa', { x: 20, z: 60 }));
    await t.step(3);
    t.say(a, 'skill_use', { skillId: LATE_SKILLS.choir, targetId: t.mob(POST.id), seq: 1 });
    await t.until(a, 'ground_mark_end', 15);
    await t.step(4);
    await t.join(t.character('Beta', { x: 24, z: 60 }));
    await t.drop(a);
    await t.step(3);
    await t.back(a);
    await t.step(16);
  },
  YARD,
);
